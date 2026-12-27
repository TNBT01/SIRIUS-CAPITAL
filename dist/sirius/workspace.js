import { h, $ } from './ui/dom.js';
export const defaults = {
    forming: true,
    price: true,
    countdown: true,
    forecast: true,
    history: true,
    width: 72,
    space: 8,
    tools: true,
    sidebar: true,
    panel: 302
};
export function workspace(root, drawings, prefs, action) {
    const card = root.parentElement, panel = $('sc-panel');
    const group = h('div', {
        class: 'sc-work'
    });
    card.before(group);
    const buttons = h('div', {
        class: 'sc-controls'
    });
    const rail = h('div', {
        class: 'sc-rail'
    }, drawings.bar, root, drawings.popover);
    const handle = h('div', {
        class: 'sc-resizer',
        role: 'separator',
        tabIndex: 0,
        'aria-label': 'Resize forecast sidebar',
        'aria-orientation': 'vertical'
    });
    const settings = h('div', {
        class: 'sc-style sc-options',
        hidden: true
    });
    card.prepend(buttons);
    card.append(rail, settings);
    group.append(card, handle, panel);
    function sync() {
        drawings.bar.hidden = !prefs.tools;
        group.classList.toggle('sc-fold', !prefs.sidebar);
        group.style.setProperty('--sc-width', prefs.panel + 'px');
        for (const name of [
            'tools',
            'sidebar'
        ])buttons.querySelector('[data-action=' + name + ']')?.setAttribute('aria-pressed', String(prefs[name]));
        try {
            localStorage.setItem('sirius-chart-1', JSON.stringify(prefs));
        } catch  {}
        action('redraw');
    }
    const dimension = (value)=>{
        prefs.panel = Math.min(510, Math.max(230, value));
        sync();
    };
    handle.onpointerdown = (e)=>handle.setPointerCapture(e.pointerId);
    handle.onpointermove = (e)=>{
        if (handle.hasPointerCapture(e.pointerId)) dimension(group.getBoundingClientRect().right - e.clientX);
    };
    handle.onkeydown = (e)=>{
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
            e.preventDefault();
            dimension(prefs.panel + (e.key === 'ArrowLeft' ? 10 : -10));
        }
    };
    const paths = {
        tools: 'M4 3H10V21H4ZM14 6H21M14 12H21M14 18H21',
        plus: 'M4 12H20M12 4V20',
        minus: 'M4 12H20',
        fit: 'M3 9V4H8M16 4H21V9M3 15V20H8M16 20H21V15',
        reset: 'M4 11A8 8 0 1 1 6 18M4 4V11H11',
        scale: 'M4 20L10 4L16 20M6 14H14M20 5V19',
        settings: 'M3 6H21M3 12H21M3 18H21M8 4V8M16 10V14M9 16V20',
        sidebar: 'M3 4H21V20H3ZM14 4V20',
        expand: 'M3 10V4H9M15 20H21V14M3 4L10 11M21 20L14 13',
        fullscreen: 'M3 9V3H9M15 3H21V9M21 15V21H15M9 21H3V15'
    };
    const names = {
        tools: 'Drawing toolbar',
        plus: 'Zoom in',
        minus: 'Zoom out',
        fit: 'Fit chart',
        reset: 'Reset chart',
        scale: 'Automatic price scale',
        settings: 'Chart options',
        sidebar: 'Forecast sidebar',
        expand: 'Expanded chart',
        fullscreen: 'Fullscreen'
    };
    let expanded = false;
    let prior = false;
    const expand = (value)=>{
        expanded = value;
        group.classList.toggle('sc-max', value);
        buttons.querySelector('[data-action=expand]')?.setAttribute('aria-pressed', String(value));
    };
    const fullscreen = (value)=>{
        group.classList.toggle('sc-full', value);
        buttons.querySelector('[data-action=fullscreen]')?.setAttribute('aria-pressed', String(value));
        expand(value || prior);
    };
    document.addEventListener('fullscreenchange', ()=>fullscreen(document.fullscreenElement === group));
    document.addEventListener('keydown', (e)=>{
        if (e.key !== 'Escape') return;
        settings.hidden = true;
        drawings.cancel();
        if (document.fullscreenElement) return;
        if (group.classList.contains('sc-full')) fullscreen(false);
        else expand(false);
    });
    const press = async (name)=>{
        if (name === 'tools' || name === 'sidebar') {
            prefs[name] = !prefs[name];
            sync();
        } else if (name === 'settings') {
            settings.hidden = !settings.hidden;
            drawings.popover.hidden = true;
        } else if (name === 'expand') {
            if (document.fullscreenElement) await document.exitFullscreen();
            else if (group.classList.contains('sc-full')) fullscreen(false);
            else expand(!expanded);
        } else if (name === 'fullscreen') {
            if (document.fullscreenElement) await document.exitFullscreen();
            else if (group.classList.contains('sc-full')) fullscreen(false);
            else {
                prior = expanded;
                try {
                    await group.requestFullscreen();
                } catch  {
                    fullscreen(true);
                }
            }
        } else action(name);
    };
    for (const key of Object.keys(paths)){
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('viewBox', '0 0 24 24');
        const path = document.createElementNS(svg.namespaceURI, 'path');
        path.setAttribute('d', paths[key]);
        svg.append(path);
        buttons.append(h('button', {
            type: 'button',
            'aria-label': names[key],
            title: names[key],
            'data-action': key,
            onclick: ()=>press(key)
        }, svg));
    }
    const go = h('button', {
        class: 'sc-go',
        onclick: ()=>action('live')
    }, 'Go to live');
    buttons.insertBefore(go, buttons.querySelector('[data-action=sidebar]'));
    for (const [key, label] of Object.entries({
        forming: 'Forming candle',
        price: 'Price line',
        countdown: 'Countdown',
        forecast: 'Predicted candle',
        history: 'Historical predictions',
        width: 'Body width %',
        space: 'Right margin (bars)'
    })){
        const value = prefs[key];
        const input = typeof value === 'boolean' ? h('input', {
            type: 'checkbox',
            checked: value,
            onchange: ()=>{
                Object.assign(prefs, {
                    [key]: input.checked
                });
                sync();
            }
        }) : h('input', {
            type: 'range',
            min: key === 'space' ? 2 : 15,
            max: key === 'space' ? 50 : 95,
            value,
            oninput: ()=>{
                Object.assign(prefs, {
                    [key]: input.valueAsNumber
                });
                sync();
            }
        });
        settings.append(h('label', {}, label, input));
    }
    for (const [key, label] of [
        [
            'bands',
            'Prediction range'
        ],
        [
            'paths',
            'Sample paths'
        ]
    ]){
        const input = h('input', {
            type: 'checkbox',
            onchange: ()=>{
                const field = $('f-' + key);
                if (field.checked !== input.checked) field.click();
            }
        });
        settings.append(h('label', {}, label, input));
        buttons.querySelector('[data-action=settings]')?.addEventListener('click', ()=>{
            input.checked = $('f-' + key).checked;
        });
    }
    sync();
    return go;
}
