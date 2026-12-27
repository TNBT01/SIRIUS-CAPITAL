import { h, fmtPrice } from './ui/dom.js';
const icons = {
    Cursor: 'M5 3L19 14H13L16 20L13 21L10 15L5 19Z',
    Crosshair: 'M12 2V22M2 12H22M8 8H16V16H8Z',
    Trend: 'M4 18L20 6M2 16H6V20H2ZM18 4H22V8H18Z',
    Extended: 'M2 20L22 4M6 14V18M17 6V10',
    Horizontal: 'M2 12H22M10 10H14V14H10Z',
    Ray: 'M4 10H8V14H4ZM8 12H22',
    Vertical: 'M12 2V22M10 10H14V14H10Z',
    Channel: 'M3 15L21 4M3 21L21 10',
    Rectangle: 'M3 5H21V19H3Z',
    Zone: 'M2 7H22M2 17H22M4 13L9 8M9 16L17 8M16 16L21 11',
    Fibonacci: 'M2 4H22M2 9H18M2 12H22M2 16H16M2 20H22',
    Brush: 'M3 20Q9 8 11 14T21 5M4 14L17 2',
    Text: 'M4 8V4H20V8M12 4V20M8 20H16',
    Arrow: 'M3 19L20 4M10 4H20V14',
    Price: 'M8 3H16M8 21H16M12 3V21M9 7L12 3L15 7M9 17L12 21L15 17',
    Time: 'M3 7V17M21 7V17M3 12H21M7 9L3 12L7 15M17 9L21 12L17 15',
    Magnet: 'M4 4V13A8 8 0 0 0 20 13V4H15V13A3 3 0 0 1 9 13V4ZM4 8H9M15 8H20',
    Lock: 'M6 10H18V21H6ZM8 10V7A4 4 0 0 1 16 7V10M12 14V17',
    Hide: 'M2 12Q12 0 22 12Q12 24 2 12ZM4 3L20 21',
    Undo: 'M9 5L3 11L9 17M3 11H15Q21 11 21 19',
    Redo: 'M15 5L21 11L15 17M21 11H9Q3 11 3 19',
    Duplicate: 'M8 8H21V21H8ZM5 16H3V3H16V5',
    Delete: 'M4 6H20M7 6L8 21H16L17 6M10 3H14M12 10V17',
    Clear: 'M3 16L14 4L21 11L12 20H7ZM7 12L14 19M13 20H22',
    Style: 'M3 6H21M3 12H21M3 18H21M7 4V8M16 10V14M10 16V20'
};
const defaults = {
    color: '#259fc9',
    width: 2,
    dash: 'Solid',
    opacity: 90,
    size: 13,
    font: 'system-ui',
    label: '',
    levels: [
        0,
        .236,
        .382,
        .5,
        .618,
        .786,
        1
    ]
};
export const drawingKey = (symbol)=>'sirius-drawings-1:' + symbol;
export function readShapes(raw) {
    const items = JSON.parse(raw);
    if (!Array.isArray(items) || !items.every((s)=>Object.hasOwn(icons, s.kind) && s.points.length >= 2 && s.points.every((p)=>Number.isFinite(p.t) && Number.isFinite(p.p)) && Array.isArray(s.levels))) throw Error('Invalid drawing data');
    return items;
}
export class Drawings {
    bar = h('div', {
        class: 'sc-tools',
        role: 'toolbar',
        'aria-label': 'Drawings'
    });
    style = h('div', {
        class: 'sc-style',
        hidden: true
    });
    buttons = new Map();
    list = [];
    undo = [];
    redo = [];
    picked;
    mode = 'Crosshair';
    prefs = {
        ...defaults
    };
    key = '';
    snap = false;
    hidden = false;
    locked = false;
    paths = [];
    gesture;
    project;
    inverse;
    invalidate;
    constructor(project, inverse, invalidate){
        this.project = project;
        this.inverse = inverse;
        this.invalidate = invalidate;
        for (const tool of Object.keys(icons)){
            const name = {
                Extended: 'Extended trend line',
                Ray: 'Horizontal ray',
                Zone: 'Support and resistance zone',
                Channel: 'Parallel channel',
                Price: 'Price measurement',
                Time: 'Time measurement',
                Brush: 'Freehand',
                Style: 'Drawing style',
                Fibonacci: 'Fibonacci retracement',
                Clear: 'Clear all drawings'
            }[tool] ?? tool;
            const b = h('button', {
                type: 'button',
                title: name,
                'aria-label': name,
                onclick: ()=>this.choose(tool)
            });
            const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
            svg.setAttribute('viewBox', '0 0 24 24');
            const path = document.createElementNS(svg.namespaceURI, 'path');
            path.setAttribute('d', icons[tool]);
            svg.append(path);
            b.append(svg);
            this.buttons.set(tool, b);
            this.bar.append(b);
        }
        this.sync();
        this.bar.after(this.style);
    }
    get popover() {
        return this.style;
    }
    get cross() {
        return this.mode !== 'Cursor';
    }
    get drawing() {
        return !!this.gesture;
    }
    instrument(symbol) {
        if (!symbol || this.key === drawingKey(symbol)) return;
        this.cancel();
        this.key = drawingKey(symbol);
        this.locked = false;
        this.undo = [];
        this.redo = [];
        this.list = [];
        this.picked = undefined;
        try {
            this.list = readShapes(localStorage.getItem(this.key) ?? '[]');
        } catch  {
            this.locked = true;
            this.bar.title = 'Stored drawings unavailable';
        }
        this.sync();
    }
    save() {
        try {
            localStorage.setItem(this.key, JSON.stringify(this.list));
        } catch  {
            this.bar.title = 'Storage full | Drawing edits are temporary';
            this.bar.classList.add('unsaved');
        }
        this.invalidate();
    }
    commit(before) {
        if (before === JSON.stringify(this.list)) return;
        this.undo.push(before);
        this.undo.splice(50);
        this.redo = [];
        this.save();
    }
    cancel() {
        if (this.gesture) this.list = readShapes(this.gesture.before);
        this.gesture = undefined;
        this.picked = undefined;
        this.mode = 'Crosshair';
        this.style.hidden = true;
        this.sync();
        this.invalidate();
    }
    sync() {
        for (const [name, b] of this.buttons){
            const on = name === this.mode || name === 'Magnet' && this.snap || name === 'Lock' && this.locked || name === 'Hide' && this.hidden;
            b.setAttribute('aria-pressed', String(on));
            b.disabled = name === 'Undo' ? !this.undo.length || this.locked : name === 'Redo' ? !this.redo.length || this.locked : name === 'Delete' || name === 'Duplicate' ? !this.picked || this.locked : name === 'Clear' ? !this.list.length || this.locked : false;
        }
    }
    choose(tool) {
        const before = JSON.stringify(this.list);
        const selected = this.picked;
        if (tool === 'Style') {
            this.edit();
            return;
        }
        if (tool === 'Magnet') this.snap = !this.snap;
        else if (tool === 'Lock') this.locked = !this.locked;
        else if (tool === 'Hide') this.hidden = !this.hidden;
        else if (tool === 'Undo' || tool === 'Redo') {
            const previous = tool === 'Undo' ? this.undo : this.redo;
            const next = tool === 'Undo' ? this.redo : this.undo;
            const state = previous.pop();
            if (state) {
                next.push(before);
                this.list = readShapes(state);
                this.save();
            }
            this.picked = undefined;
        } else if (tool === 'Delete' || tool === 'Duplicate' || tool === 'Clear') {
            if (tool === 'Clear' && confirm('Clear all drawings on this instrument and timeframe?')) this.list = [];
            if (tool === 'Delete') this.list = this.list.filter((item)=>item !== selected);
            if (tool === 'Duplicate' && selected) {
                this.list.push({
                    ...selected,
                    points: selected.points.map((pt)=>{
                        const { x, y } = this.project(pt);
                        return this.inverse({
                            x: x + 12,
                            y: y + 12
                        }, false);
                    })
                });
            }
            this.picked = undefined;
            this.commit(before);
        } else {
            this.mode = tool;
            this.picked = undefined;
        }
        this.style.hidden = true;
        this.sync();
        this.invalidate();
    }
    edit() {
        if (!this.style.hidden) {
            this.style.hidden = true;
            return;
        }
        const item = this.locked ? undefined : this.picked;
        const source = item ?? this.prefs;
        const field = (title, input)=>h('label', {}, title, input);
        const input = (name, value, type = 'text')=>h('input', {
                type,
                'aria-label': name,
                value
            });
        const color = input('Color', source.color, 'color'), width = input('Thickness', source.width, 'number');
        const opacity = input('Opacity', source.opacity, 'range'), size = input('Font size', source.size, 'number');
        const text = input('Label', source.label), levels = input('Levels', source.levels.join(','));
        const font = h('select', {
            'aria-label': 'Font family'
        }, ...[
            'system-ui',
            'serif',
            'monospace'
        ].map((f)=>h('option', {
                selected: f === source.font
            }, f)));
        const line = h('select', {
            'aria-label': 'Line style'
        }, ...[
            'Solid',
            'Dashed',
            'Dotted'
        ].map((s)=>h('option', {
                selected: s === source.dash
            }, s)));
        this.style.replaceChildren(field('Color', color), field('Thickness', width), field('Line', line), field('Opacity', opacity), field('Text size', size), field('Font', font), field('Label', text), field('Fib levels', levels), h('button', {
            class: 'btn small',
            onclick: ()=>{
                const values = levels.value.split(',').map(Number);
                if (!values.every(Number.isFinite) || !levels.value.trim() || !width.valueAsNumber || !size.valueAsNumber) return alert('Enter a width, size and comma-separated levels.');
                const before = JSON.stringify(this.list);
                Object.assign(source, {
                    color: color.value,
                    width: Math.min(12, Math.max(1, width.valueAsNumber)),
                    dash: line.value,
                    font: font.value,
                    opacity: opacity.valueAsNumber,
                    size: Math.max(8, Math.min(50, size.valueAsNumber)),
                    label: text.value,
                    levels: values
                });
                this.commit(before);
                this.style.hidden = true;
                this.sync();
            }
        }, 'Apply'));
        this.style.hidden = false;
    }
    start(id, pos) {
        if (this.locked || this.hidden || !this.key) return false;
        const before = JSON.stringify(this.list);
        let handle = -1;
        if (this.mode === 'Cursor' || this.mode === 'Crosshair') {
            const ctx = this.bar.ownerDocument.querySelector('#chart canvas').getContext('2d');
            ctx.save();
            ctx.resetTransform();
            ctx.lineWidth = 14;
            const found = this.paths.slice().reverse().find(({ shape, path, handles })=>{
                handle = handles.findIndex((pt)=>Math.hypot(pt.x - pos.x, pt.y - pos.y) < 9);
                return handle >= 0 && shape === this.picked || ctx.isPointInStroke(path, pos.x, pos.y);
            });
            ctx.restore();
            this.picked = found?.shape;
            this.sync();
            this.invalidate();
            if (!found) return false;
        } else {
            const a = this.inverse(pos, this.snap);
            const label = this.mode === 'Text' ? prompt('Annotation', this.prefs.label) : this.prefs.label;
            if (label == null) return true;
            this.picked = {
                ...this.prefs,
                kind: this.mode,
                label,
                points: [
                    a,
                    a
                ]
            };
            this.list.push(this.picked);
            handle = 1;
        }
        this.gesture = {
            id,
            origin: pos,
            before,
            handle,
            initial: this.picked.points.map(this.project)
        };
        return true;
    }
    move(id, pos) {
        const drag = this.gesture, item = this.picked;
        if (!drag || drag.id !== id || !item) return false;
        if (item.kind === 'Brush' && this.mode === 'Brush') item.points.push(this.inverse(pos, this.snap));
        else if (drag.handle >= 0) item.points[drag.handle] = this.inverse(pos, this.snap);
        else item.points = drag.initial.map((p)=>this.inverse({
                x: p.x + pos.x - drag.origin.x,
                y: p.y + pos.y - drag.origin.y
            }, false));
        this.invalidate();
        return true;
    }
    end(id, cancel) {
        const drag = this.gesture;
        if (!drag || drag.id !== id) return false;
        if (cancel) this.cancel();
        else {
            this.gesture = undefined;
            if (this.mode === 'Channel' && this.picked?.points.length === 2) {
                const p = this.project(this.picked.points[0]);
                this.picked.points.push(this.inverse({
                    x: p.x,
                    y: p.y + 30
                }, false));
            }
            this.commit(drag.before);
            this.mode = 'Crosshair';
            this.sync();
            this.invalidate();
        }
        return true;
    }
    paint(g, w, height) {
        this.paths = [];
        if (this.hidden) return;
        g.save();
        g.beginPath();
        g.rect(0, 0, w, height);
        g.clip();
        for (const shape of this.list){
            const { kind, points } = shape;
            const pts = points.map(this.project);
            const { x, y } = pts[0], { x: x2, y: y2 } = pts.at(-1);
            const path = new Path2D();
            const line = (a, b, c, d)=>{
                path.moveTo(a, b);
                path.lineTo(c, d);
            };
            let label = shape.label;
            g.font = shape.size + 'px ' + (shape.font ?? 'system-ui');
            g.globalAlpha = shape.opacity / 100;
            g.strokeStyle = g.fillStyle = shape.color;
            g.lineWidth = shape.width;
            g.setLineDash(shape.dash === 'Solid' ? [] : shape.dash === 'Dashed' ? [
                7,
                4
            ] : [
                2,
                4
            ]);
            switch(kind){
                case 'Extended':
                    {
                        const dx = pts[1].x - x, dy = pts[1].y - y, scale = 2 * (w + height) / Math.max(.001, Math.hypot(dx, dy));
                        line(x - dx * scale, y - dy * scale, x + dx * scale, y + dy * scale);
                        break;
                    }
                case 'Horizontal':
                    line(0, y2, w, y2);
                    break;
                case 'Ray':
                    line(x, y2, w, y2);
                    break;
                case 'Vertical':
                    line(x2, 0, x2, height);
                    break;
                case 'Channel':
                    {
                        const second = pts[1];
                        line(x, y, second.x, second.y);
                        line(x2, y2, x2 + second.x - x, y2 + second.y - y);
                        break;
                    }
                case 'Zone':
                case 'Rectangle':
                    path.rect(x, y, (kind === 'Zone' ? w : x2) - x, y2 - y);
                    g.globalAlpha *= .14;
                    g.fill(path);
                    g.globalAlpha = shape.opacity / 100;
                    break;
                case 'Fibonacci':
                    for (const level of shape.levels){
                        const price = points[0].p + level * (points[1].p - points[0].p);
                        const py = this.project({
                            t: points[0].t,
                            p: price
                        }).y;
                        line(x, py, x2, py);
                        g.fillText(level + '  ' + fmtPrice(price), Math.min(x, x2) + 3, py - 3);
                    }
                    break;
                case 'Brush':
                    path.moveTo(x, y);
                    for (const a of pts)path.lineTo(a.x, a.y);
                    break;
                case 'Text':
                    line(x2, y2, x2 + g.measureText(label).width, y2);
                    break;
                case 'Arrow':
                    {
                        const rad = Math.atan2(y2 - y, x2 - x);
                        line(x, y, x2, y2);
                        for (const d of [
                            -.45,
                            .45
                        ])line(x2, y2, x2 - 12 * Math.cos(rad + d), y2 - 12 * Math.sin(rad + d));
                        break;
                    }
                case 'Price':
                    line(x, y, x2, y);
                    line(x2, y, x2, y2);
                    label += ' ' + fmtPrice(points[1].p - points[0].p) + ' (' + ((points[1].p / points[0].p - 1) * 100).toFixed(2) + '%)';
                    break;
                case 'Time':
                    line(x, y, x, y2);
                    line(x, y2, x2, y2);
                    label += ' ' + ((points[1].t - points[0].t) / 60000).toFixed(1) + ' min';
                    break;
                default:
                    line(x, y, x2, y2);
            }
            g.stroke(path);
            if (label) g.fillText(label, x2, y2 - 5);
            if (this.picked === shape && !this.locked) for (const p of pts)g.fillRect(p.x - 3, p.y - 3, 6, 6);
            this.paths.push({
                shape,
                path,
                handles: pts
            });
        }
        g.restore();
    }
}
