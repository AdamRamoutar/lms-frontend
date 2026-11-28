const adminMain = document.querySelector('.admin');

function showAdminHome() {
    const heading = document.createElement('h1');
    heading.textContent = 'Admin';

    const intro = document.createElement('p');
    intro.textContent = 'You are signed in as an administrator.';

    const link = document.createElement('a');
    link.className = 'button';
    link.href = 'admin-content.html';
    link.textContent = 'Content';

    adminMain.replaceChildren(heading, intro, link);
}

async function loadAdmin() {
    if (await confirmAdminAccess(adminMain)) {
        showAdminHome();
    }
}

loadAdmin();