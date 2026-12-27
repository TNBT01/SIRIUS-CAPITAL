import { brand } from './brand.js';
import { h } from './ui/dom.js';
export async function connection(change) {
    const status = async ()=>{
        const res = await fetch('/api/status', {
            cache: 'no-store',
            signal: AbortSignal.timeout(6000)
        });
        if (!res.ok) throw Error();
        return res.json();
    };
    const state = await status().catch(()=>null);
    if (state?.auth === 'Authenticated') document.body.toggleAttribute('data-broker', true);
    if (state?.mode === 'practice') return;
    const hosted = state?.mode === 'hosted';
    const local = state?.mode === 'private';
    if (state && !local && !hosted) return;
    const button = h('button', {
        class: 'btn small',
        id: 'broker-button'
    }, 'Upstox');
    document.getElementById('engine').before(button);
    const dialog = h('dialog', {
        class: 'sc-auth',
        'aria-labelledby': 'connect-title'
    });
    const token = h('input', {
        type: 'password',
        autocomplete: 'off',
        maxLength: 16384,
        'aria-label': 'Upstox Analytics Token',
        spellcheck: false
    });
    const login = h('input', {
        type: 'password',
        autocomplete: 'off',
        'aria-label': 'Private application password',
        placeholder: 'Private application password'
    });
    const save = h('input', {
        type: 'checkbox'
    });
    const message = h('div', {
        role: 'status'
    });
    const show = h('button', {
        type: 'button',
        class: 'btn',
        onclick: ()=>{
            token.type = token.type === 'password' ? 'text' : 'password';
            show.textContent = token.type === 'password' ? 'Show' : 'Hide';
        }
    }, 'Show');
    const submit = h('button', {
        class: 'btn primary',
        type: 'submit'
    }, 'Connect Upstox');
    const action = (title, name)=>h('button', {
            class: 'btn',
            type: 'button',
            onclick: ()=>void send(name)
        }, title);
    const disconnect = action('Disconnect', 'logout');
    const reconnect = action('Reconnect', 'saved');
    const skip = h('button', {
        type: 'button',
        class: 'btn',
        onclick: ()=>{
            dialog.close();
            if (!connected) void change(false);
        }
    }, 'Continue without Upstox');
    const form = h('form', {
        autocomplete: 'off'
    }, h('b', {}, brand.app), h('h2', {
        id: 'connect-title'
    }, 'Connect Market Data'), hosted ? login : null, h('label', {}, 'Enter your Upstox Read-Only Analytics Token', h('div', {}, token, show)), local ? h('label', {}, save, ' Remember on this device') : null, local ? h('small', {}, 'Saved in plaintext in the local .env file. Avoid on shared computers.') : null, message, submit, skip, h('div', {}, disconnect, local ? reconnect : null, local ? action('Clear saved credentials', 'clear') : null), h('a', {
        href: 'https://upstox.com/developer/api-documentation/analytics-token/',
        target: '_blank',
        rel: 'noopener noreferrer'
    }, 'How to obtain an Analytics Token'));
    dialog.append(form);
    document.body.append(dialog);
    let connected = false, busy = false;
    function display(on) {
        connected = on;
        document.body.toggleAttribute('data-broker', on);
        button.textContent = on ? 'Upstox | Connected' : 'Connect Upstox';
        submit.textContent = on ? 'Change token' : 'Connect Upstox';
        disconnect.hidden = !on;
        login.hidden = on;
        skip.textContent = on ? 'Close' : 'Continue without Upstox';
        message.textContent = on ? 'Connected' : 'Disconnected';
    }
    function open() {
        if (!dialog.open) dialog.showModal();
    }
    button.onclick = open;
    dialog.onclose = ()=>{
        token.value = login.value = '';
        token.type = 'password';
        show.textContent = 'Show';
        save.checked = false;
    };
    dialog.oncancel = (ev)=>{
        ev.preventDefault();
        if (!busy) skip.click();
    };
    form.onsubmit = (ev)=>{
        ev.preventDefault();
        void send('connect');
    };
    async function send(action) {
        if (busy) return;
        busy = true;
        for (const b of form.querySelectorAll('button'))b.disabled = true;
        message.textContent = 'Connecting to live market data...';
        try {
            const body = JSON.stringify({
                action,
                token: token.value.trim(),
                login: login.value,
                save: save.checked && action === 'connect'
            });
            token.value = login.value = '';
            const response = await fetch('/api/session', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'X-Sirius': '1'
                },
                body,
                signal: AbortSignal.timeout(18000)
            });
            if (!response.headers.get('content-type')?.includes('application/json')) throw Error();
            const result = await response.json();
            if (response.status === 401 && hosted && action === 'connect') login.hidden = false;
            if (!response.ok) throw Error(result.error || 'Connection failed.');
            display(result.connected);
            if (connected || action === 'logout' || action === 'clear') {
                dialog.close();
                await change(connected);
            } else open();
        } catch (e) {
            message.textContent = e instanceof Error && /^(Upstox|Enter |Private |Authentication |Rate |Market |Unable )/.test(e.message) ? e.message : 'Connection unavailable. Retry in a moment.';
            open();
        } finally{
            busy = false;
            for (const b of form.querySelectorAll('button'))b.disabled = false;
        }
    }
    display(state?.auth === 'Authenticated');
    window.addEventListener('broker-expired', async ()=>{
        if (!connected || busy || dialog.open) return;
        const latest = await status().catch(()=>null);
        if (!latest || latest.auth === 'Authenticated') return;
        await change(false);
        display(false);
        message.textContent = 'Session expired. Renew or reconnect your token.';
        open();
    });
    if (local && !connected && state.auth === 'Auth failed') {
        message.textContent = 'Session expired. Enter a new token.';
        open();
    } else if (local && !connected) await send('saved');
    else if (hosted && !connected) open();
    else if (!state) {
        button.onclick = ()=>location.reload();
        button.textContent = 'Retry market connection';
    }
}
