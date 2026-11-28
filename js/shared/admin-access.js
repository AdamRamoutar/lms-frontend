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
    const currentPage = window.location.pathname.split('/').pop() + window.location.search;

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