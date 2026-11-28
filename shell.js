const shell = window.idlequestShell;
const tabList = document.getElementById('tabs');
const gridButton = document.getElementById('grid');
const focusLayoutButton = document.getElementById('focus-layout');
const entries = new Map();
let selectedId;

const newTabButton = document.getElementById('new-tab');
const newPaneButton = document.getElementById('new-pane');
newTabButton.addEventListener('click', () => shell.newTab());
newPaneButton.addEventListener('click', () => shell.newTab());
gridButton.addEventListener('click', () => shell.toggleLayout('grid'));
focusLayoutButton.addEventListener('click', () => shell.toggleLayout('focus'));

function createEntry(id) {
    const group = document.createElement('div');
    group.className = 'tab-group';
    group.setAttribute('role', 'presentation');

    const tab = document.createElement('button');
    tab.type = 'button';
    tab.className = 'tab';
    tab.setAttribute('role', 'tab');
    tab.addEventListener('click', () => shell.selectTab(id));
    tab.addEventListener('auxclick', event => {
        if (event.button === 1) {
            event.preventDefault();
            shell.closeTab(id);
        }
    });
    tab.addEventListener('keydown', event => {
        if (event.key === 'Delete') {
            event.preventDefault();
            shell.closeTab(id);
            return;
        }
        const tabs = Array.from(tabList.querySelectorAll('[role="tab"]'));
        const current = tabs.indexOf(tab);
        let next;
        switch (event.key) {
            case 'ArrowRight': next = (current + 1) % tabs.length; break;
            case 'ArrowLeft': next = (current + tabs.length - 1) % tabs.length; break;
            case 'Home': next = 0; break;
            case 'End': next = tabs.length - 1; break;
            default: return;
        }
        event.preventDefault();
        tabs[next].focus();
    });

    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'close-tab';
    close.addEventListener('click', () => shell.closeTab(id));
    const glyph = document.createElement('span');
    glyph.className = 'close-icon';
    glyph.setAttribute('aria-hidden', 'true');
    close.append(glyph);
    group.append(tab, close);
    tabList.append(group);
    return { group, tab, close };
}

tabList.addEventListener('wheel', event => {
    if (Math.abs(event.deltaX) >= Math.abs(event.deltaY) || event.ctrlKey) return;
    if (tabList.scrollWidth <= tabList.clientWidth) return;
    tabList.scrollLeft += event.deltaY;
    event.preventDefault();
}, { passive: false });

function render(state) {
    const liveIds = new Set(state.tabs.map(item => item.id));
    for (const [id, entry] of entries) {
        if (!liveIds.has(id)) {
            entry.group.remove();
            entries.delete(id);
        }
    }

    for (const item of state.tabs) {
        let entry = entries.get(item.id);
        if (!entry) {
            entry = createEntry(item.id);
            entries.set(item.id, entry);
        }
        const selected = item.id === state.activeId;
        entry.group.classList.toggle('selected', selected);
        entry.tab.textContent = item.title;
        entry.tab.title = item.title;
        entry.tab.tabIndex = selected ? 0 : -1;
        entry.tab.setAttribute('aria-selected', String(selected));
        entry.close.tabIndex = selected ? 0 : -1;
        entry.close.title = 'Close ' + item.title;
        entry.close.setAttribute('aria-label', entry.close.title);
    }

    newTabButton.disabled = state.tabs.length >= state.maxSessions;
    newTabButton.title = newTabButton.disabled ? `Limit of ${state.maxSessions} sessions reached` : 'New session';
    const pane = state.emptyPane;
    newPaneButton.hidden = !pane || newTabButton.disabled;
    if (pane) {
        newPaneButton.style.left = pane.x + pane.width / 2 + 'px';
        newPaneButton.style.top = pane.y + pane.height / 2 + 'px';
    }
    gridButton.disabled = state.tabs.length < 2;
    gridButton.setAttribute('aria-pressed', String(state.layoutMode === 'grid'));
    gridButton.title = state.layoutMode === 'grid' ? 'Show selected session' : 'Show all sessions in a grid';
    focusLayoutButton.disabled = gridButton.disabled;
    focusLayoutButton.setAttribute('aria-pressed', String(state.layoutMode === 'focus'));
    if (selectedId !== state.activeId) {
        entries.get(state.activeId)?.group.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        selectedId = state.activeId;
    }
}

// Register the listener before the initial request so an intervening update wins.
let receivedState = false;
const unsubscribe = shell.onState(state => {
    receivedState = true;
    render(state);
});
shell.getState().then(state => {
    if (!receivedState) render(state);
});
window.addEventListener('pagehide', unsubscribe, { once: true });
