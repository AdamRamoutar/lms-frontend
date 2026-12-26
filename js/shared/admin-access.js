// ---------- Access ----------

// Draws a heading, a sentence and an optional button into a container, for everything shown instead of an admin screen.
function showAccessMessage(container, title, text, linkText, href) {
    const heading = document.createElement('h1');
    heading.textContent = title;

    const paragraph = document.createElement('p');
    paragraph.textContent = text;

    container.replaceChildren(heading, paragraph);

    if (linkText) {
        const link = document.createElement('a');
        link.className = 'button';
        link.href = href;
        link.textContent = linkText;
        container.append(link);
    }
}

// Sends a logged-out visitor to log in, and back to this page afterwards.
function showLoginPrompt(container) {
    const currentPage = getCurrentPageAddress();

    showAccessMessage(
        container,
        'Log in to continue',
        'The admin area is for administrators.',
        'Log in',
        `login.html?${new URLSearchParams({ next: currentPage })}`
    );
}

function showNoAccess(container) {
    showAccessMessage(container, 'No access', 'This area is for administrators.', 'Back to levels', 'levels.html');
}

// Checks with the server that the logged-in person is an admin. Returns true if so.
// Otherwise it explains why in the container and returns false. The server refuses every admin request anyway,
// so this only decides what the page says.
async function confirmAdminAccess(container) {
    const result = await fetchCurrentUser();

    if (result.state === 'logged-out') {
        showLoginPrompt(container);
        return false;
    }

    if (result.state === 'error') {
        showAccessMessage(container, 'Something went wrong', 'Sorry, we could not check your account. Please refresh the page or try again later.');
        return false;
    }

    if (result.user.role !== 'admin') {
        showNoAccess(container);
        return false;
    }

    return true;
}

// ---------- Messages that stay in view ----------

// Brings an element into the middle of the window. Reduced motion means no smooth scrolling.
function scrollToElement(element) {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    element.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'center' });
}

// A short message that floats over the page, so it can be seen without scrolling.
// A success fades by itself. An error stays until it is dismissed, because it needs to be read (and its link clicked).
// link is optional, as { text, href }. It opens in a new tab, so nothing typed on this page is lost.
function showToast(text, kind = 'success', link = null) {
    let region = document.querySelector('.toast-region');

    if (!region) {
        region = document.createElement('div');
        region.className = 'toast-region';
        document.body.append(region);
    }

    const toast = document.createElement('div');
    toast.className = `toast toast-${kind}`;
    toast.setAttribute('role', kind === 'error' ? 'alert' : 'status');

    const message = document.createElement('span');
    message.textContent = text;

    if (link) {
        const anchor = document.createElement('a');
        anchor.href = link.href;
        anchor.target = '_blank';
        anchor.rel = 'noopener noreferrer';
        anchor.textContent = link.text;
        message.append(' ', anchor);
    }

    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'toast-close';
    close.setAttribute('aria-label', 'Dismiss message');
    close.textContent = '×';
    close.addEventListener('click', () => toast.remove());

    toast.append(message, close);
    region.append(toast);

    // Only the latest few are kept, so a run of messages can't fill the screen.
    while (region.children.length > 3) {
        region.firstElementChild.remove();
    }

    if (kind !== 'error') {
        setTimeout(() => toast.remove(), 4000);
    }
}

// ---------- Messages under an item ----------

const itemTimers = new WeakMap();
const itemPointerHandlers = new WeakMap();

// Puts a message away: its text, the red outline on the item, and any red boxes inside it.
function clearItemNotice(owner, target) {
    clearTimeout(itemTimers.get(owner));
    document.removeEventListener('pointerdown', itemPointerHandlers.get(owner));

    owner.classList.remove('has-error');
    owner.querySelectorAll('[aria-invalid]').forEach((element) => element.removeAttribute('aria-invalid'));

    target.textContent = '';
    target.classList.remove('is-success');
}

// Shows a message under an item, and arranges for it to go away by itself.
// kind is 'info', 'success', 'error' or 'busy'. A busy message ("Saving...") is replaced by the result, so it has no timer.
// An error also goes when the person clicks anywhere outside the item.
function showItemNotice(owner, target, text, kind = 'info') {
    clearTimeout(itemTimers.get(owner));
    document.removeEventListener('pointerdown', itemPointerHandlers.get(owner));

    target.textContent = text;
    target.classList.toggle('is-success', kind === 'success');
    owner.classList.toggle('has-error', kind === 'error');

    if (text === '' || kind === 'busy') {
        return;
    }

    itemTimers.set(owner, setTimeout(() => clearItemNotice(owner, target), kind === 'error' ? 10000 : 4000));

    if (kind === 'error') {
        const handler = (event) => {
            if (!owner.contains(event.target)) {
                clearItemNotice(owner, target);
            }
        };

        itemPointerHandlers.set(owner, handler);
        document.addEventListener('pointerdown', handler);
    }
}

// ---------- Where the admin was ----------

// This page's address without the folder part, such as "admin-content.html?subject=3&lesson=12".
function getCurrentPageAddress() {
    return window.location.pathname.split('/').pop() + window.location.search;
}

const ADMIN_PLACE_KEY = `${SITE_NAME}_admin_place`;

// Remembers where the admin is in the content page, so the admin home can offer to go back there.
// sessionStorage belongs to this tab and clears when it closes. Storage can be unavailable, so a failure just means nothing is remembered.
function rememberAdminPlace(address, label) {
    try {
        sessionStorage.setItem(ADMIN_PLACE_KEY, JSON.stringify({ address, label }));
    }
    catch {
        // Not remembering is fine: the admin home simply won't offer to continue.
    }
}

// The remembered place, or null if there isn't one, or if it isn't a plain content-page address.
// The check works like the login page's "next" check: only an address of this site's content page is ever followed.
function readAdminPlace() {
    try {
        const place = JSON.parse(sessionStorage.getItem(ADMIN_PLACE_KEY));
        const isSafe = typeof place?.address === 'string'
            && /^admin-content\.html\?[\w=&-]*$/.test(place.address)
            && typeof place.label === 'string';

        return isSafe ? place : null;
    }
    catch {
        return null;
    }
}

// ---------- Words shared by the admin pages ----------

// "1 video", "3 videos".
function countText(count, singular, plural = `${singular}s`) {
    return `${count} ${count === 1 ? singular : plural}`;
}

// What a lesson holds, in a few words: "notes, 2 videos, 5 quiz questions", "1 video" or "empty".
// Used by the content tree and the needs attention list.
// The attention list's rows don't carry question_count yet. undefined isn't > 0, so they simply leave the quiz out.
function describeLessonContent(lesson) {
    const parts = [];

    if (lesson.has_notes) {
        parts.push('notes');
    }

    if (lesson.video_count > 0) {
        parts.push(countText(lesson.video_count, 'video'));
    }

    if (lesson.question_count > 0) {
        parts.push(countText(lesson.question_count, 'quiz question'));
    }

    return parts.length > 0 ? parts.join(', ') : 'empty';
}