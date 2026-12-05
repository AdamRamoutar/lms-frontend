const adminMain = document.querySelector('.admin');

// The admin home: the way into the content page and, if this tab was working there earlier, a way straight back.
function showAdminHome() {
    const heading = document.createElement('h1');
    heading.textContent = 'Admin';

    const intro = document.createElement('p');
    intro.textContent = 'You are signed in as an administrator.';

    const actions = document.createElement('div');
    actions.className = 'admin-home-actions';

    const contentLink = document.createElement('a');
    contentLink.href = 'admin-content.html';
    contentLink.textContent = 'Content';

    const place = readAdminPlace();
    const parts = [heading, intro];

    // With somewhere to go back to, Continue is the main button, and Content becomes the quieter second choice.
    if (place) {
        const lastPlace = document.createElement('p');
        lastPlace.className = 'admin-home-last';
        lastPlace.textContent = `Last open: ${place.label}`;

        const continueLink = document.createElement('a');
        continueLink.className = 'button';
        continueLink.href = place.address;
        continueLink.textContent = 'Continue where you left off';

        contentLink.className = 'button button-secondary';
        actions.append(continueLink, contentLink);
        parts.push(lastPlace);
    }
    else {
        contentLink.className = 'button';
        actions.append(contentLink);
    }

    parts.push(actions);
    adminMain.replaceChildren(...parts);
}


async function loadAdmin() {
    if (await confirmAdminAccess(adminMain)) {
        showAdminHome();
    }
}

loadAdmin();