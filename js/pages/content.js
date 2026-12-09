const panel = document.querySelector('.course-panel');
const panelContent = document.querySelector('.course-panel-content');
const mainArea = document.querySelector('.course-main');
const backLink = document.querySelector('.back-link');

const lessonParam = new URLSearchParams(window.location.search).get('subtopic');

// The lesson's public details, what the content request answered, and which sections this lesson has.
// The panel and the heading always draw from the details, even when the content itself is refused.
let context = null;
let access = null;
let availableSections = [];
let progressState = 'logged-out';
let isSavingProgress = false;

// Only web addresses are allowed as video links, so a bad value in the database can't run code when clicked.
// URL.protocol includes the colon, so it is "https:" and not "https".
function isSafeVideoLink(link) {
    try {
        const { protocol } = new URL(link);
        return protocol === 'https:' || protocol === 'http:';
    }
    catch {
        return false;
    }
}

// Only Bunny's own player is ever put inside the page, and only over https. The server builds the address,
// and this is a second check, so a bad value in the database can't load another website inside Carivo.
const BUNNY_PLAYER_HOST = 'player.mediadelivery.net';

function isSafeEmbedUrl(address) {
    try {
        const { protocol, hostname } = new URL(address);
        return protocol === 'https:' && hostname === BUNNY_PLAYER_HOST;
    }
    catch {
        return false;
    }
}

// Bunny's player in a box that keeps a 16:9 shape. Nothing plays until the student presses play, including after picking
// another video from the list, and preload=false means nothing downloads until then, which saves mobile data.
function createPlayer(video, label) {
    const source = new URL(video.embed_url);
    source.searchParams.set('autoplay', 'false');
    source.searchParams.set('preload', 'false');

    const frame = document.createElement('div');
    frame.className = 'video-frame';

    // The title names the player for screen readers, which announce an iframe by its title.
    const player = document.createElement('iframe');
    player.src = source.href;
    player.title = label;
    player.loading = 'lazy';
    player.allow = 'accelerometer; gyroscope; autoplay; encrypted-media; picture-in-picture';
    player.allowFullscreen = true;

    frame.append(player);
    return frame;
}

// A video from before Bunny: its old link, which opens in a new tab. Removed in step 5g-5, once every video is on Bunny.
function createOldVideoLink(video, index) {
    const link = document.createElement('a');
    link.className = 'button';
    link.href = video.video_link;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = `Watch: ${getVideoLabel(video, index)}`;
    return link;
}

function createMessage(text) {
    const paragraph = document.createElement('p');
    paragraph.textContent = text;
    return paragraph;
}

function getCurrentPageAddress() {
    return window.location.pathname.split('/').pop() + window.location.search;
}

// A box with a message and an optional button, for lessons the student can't open yet.
function createPrompt(message, linkText, href) {
    const box = document.createElement('div');
    box.className = 'lesson-prompt';
    box.append(createMessage(message));

    if (linkText) {
        const link = document.createElement('a');
        link.className = 'button';
        link.href = href;
        link.textContent = linkText;
        box.append(link);
    }

    return box;
}

function getVideoLabel(video, index) {
    return video.title?.trim() || `Video ${index + 1}`;
}

// The lesson's video section: one player inside the page, and, when there are several videos, a list to switch between them.
// The heading above the player names the video that's showing. Switching replaces the player, which also stops the one playing.
function renderVideo(lesson, heading) {
    const videos = lesson.videos;

    if (videos.length === 0) {
        return createMessage('No video has been added to this lesson yet.');
    }

    // A video's own title, or a number. A lesson's only video, with no title, is just "Video".
    const nameOf = (video, index) => video.title?.trim() || (videos.length === 1 ? 'Video' : `Video ${index + 1}`);

    const section = document.createElement('div');
    section.className = 'lesson-video';

    // The player, or for an old video its link, goes here. Only this part changes when another video is picked.
    const stage = document.createElement('div');
    stage.className = 'video-stage';
    section.append(stage);

    const pickerButtons = [];

    function show(index) {
        const video = videos[index];
        const name = nameOf(video, index);

        heading.textContent = name;

        if (video.embed_url && isSafeEmbedUrl(video.embed_url)) {
            stage.replaceChildren(createPlayer(video, name));
        }
        else if (video.video_link && isSafeVideoLink(video.video_link)) {
            stage.replaceChildren(createOldVideoLink(video, index));
        }
        else {
            stage.replaceChildren(createMessage(`${name} is not available.`));
        }

        // aria-current tells a screen reader which video is showing, and the CSS uses the same attribute for the highlight.
        pickerButtons.forEach((button, buttonIndex) => {
            if (buttonIndex === index) {
                button.setAttribute('aria-current', 'true');
            }
            else {
                button.removeAttribute('aria-current');
            }
        });
    }

    if (videos.length > 1) {
        const picker = document.createElement('ol');
        picker.className = 'video-picker';
        // Removing the list markers in CSS makes Safari drop the list meaning, so it's restored here.
        picker.setAttribute('role', 'list');
        picker.setAttribute('aria-label', 'Videos in this lesson');

        videos.forEach((video, index) => {
            const item = document.createElement('li');
            const button = document.createElement('button');
            button.type = 'button';
            button.textContent = `${index + 1}. ${nameOf(video, index)}`;
            button.addEventListener('click', () => show(index));

            pickerButtons.push(button);
            item.append(button);
            picker.append(item);
        });

        section.append(picker);
    }

    show(0);
    return section;
}

function renderNotes(lesson) {
    const notes = document.createElement('div');
    notes.className = 'lesson-notes-text';
    notes.textContent = lesson.note_content;
    return notes;
}

// Each section is described once here. Adding one later, such as practice, is one more entry.
// labelFor gives the section's name for this lesson: a lesson with several videos says "Videos".
const SECTIONS = [
    {
        key: 'video',
        labelFor: (details) => (details.video_count > 1 ? 'Videos' : 'Video'),
        exists: (details) => details.has_video,
        render: renderVideo
    },
    {
        key: 'notes',
        labelFor: () => 'Notes',
        exists: (details) => details.has_notes,
        render: renderNotes
    }
];

// The prompt depends on why the lesson was refused: no subscription, no login, or something else.
function createBlockedPrompt(blocked) {
    if (blocked.code === 'SUBSCRIPTION_REQUIRED') {
        return createPrompt(`Subscribe to ${context.level_name} to view this lesson. Subscriptions are coming soon.`);
    }

    if (blocked.status === 401) {
        const currentPage = getCurrentPageAddress();

        return createPrompt(
            blocked.message || 'Please log in to view this lesson.',
            'Log in or create an account',
            `login.html?${new URLSearchParams({ next: currentPage })}`
        );
    }

    return createPrompt('Sorry, we could not load this lesson. Please try again later.');
}

// The content request answers with the lesson, or with the reason it was refused. Only a network failure throws.
async function fetchContent(lessonId) {
    const response = await fetch(`${API_URL}/subtopics/${lessonId}`, { headers: buildRequestHeaders() });

    if (response.ok) {
        return { lesson: await response.json() };
    }

    const body = await response.json().catch(() => ({}));

    return { blocked: { status: response.status, code: body.code ?? null, message: body.error ?? '' } };
}

function readSection() {
    const requested = new URLSearchParams(window.location.search).get('section');

    return availableSections.find((section) => section.key === requested) ?? availableSections[0] ?? null;
}

// What the progress control should show for this lesson: logged out, complete, not complete,
// or unavailable if the request failed. The lesson still shows when progress can't be loaded.
async function loadProgressState() {
    if (!isLoggedIn()) {
        return 'logged-out';
    }

    try {
        const response = await fetch(`${API_URL}/subjects/${context.subject_id}/progress`, { headers: buildRequestHeaders() });

        // The stored token is no longer good, so the student is treated as logged out.
        if (response.status === 401) {
            clearToken();
            return 'logged-out';
        }

        if (!response.ok) {
            return 'unavailable';
        }

        const completedLessons = await response.json();

        return completedLessons.some((entry) => entry.subtopic_id === context.id) ? 'complete' : 'incomplete';
    }
    catch (err) {
        console.error(err);
        return 'unavailable';
    }
}

// The button's words and look come from the state, so the first draw and every update agree.
function styleProgressButton(button) {
    const isComplete = progressState === 'complete';

    button.textContent = isComplete ? 'Mark as incomplete' : 'Mark as complete';
    button.className = isComplete ? 'button button-secondary progress-button' : 'button progress-button';
}

function createCompletedBadge() {
    const badge = document.createElement('span');
    badge.className = 'badge badge-complete';
    badge.textContent = 'Completed';
    return badge;
}

// Brings the badge and the button in line with progressState without redrawing the lesson.
function updateProgressUi() {
    const titleRow = mainArea.querySelector('.lesson-title-row');
    const badge = titleRow.querySelector('.badge-complete');

    styleProgressButton(mainArea.querySelector('.progress-button'));

    if (progressState === 'complete' && !badge) {
        titleRow.append(createCompletedBadge());
    }

    if (progressState !== 'complete' && badge) {
        badge.remove();
    }
}

// Marks the lesson complete or incomplete, whichever it isn't now. The server routes are safe to repeat.
async function toggleProgress(button, message) {
    if (isSavingProgress) {
        return;
    }

    isSavingProgress = true;

    const wasComplete = progressState === 'complete';

    button.disabled = true;
    button.textContent = 'Saving...';
    message.textContent = '';

    try {
        const response = await fetch(`${API_URL}/subtopics/${context.id}/progress`, {
            method: wasComplete ? 'DELETE' : 'PUT',
            headers: buildRequestHeaders()
        });

        // The token is no longer good, so the student is treated as logged out and offered the login link.
        if (response.status === 401) {
            clearToken();
            progressState = 'logged-out';
            selectSection();
            return;
        }

        if (!response.ok) {
            throw new Error(`Request failed (${response.status})`);
        }

        progressState = wasComplete ? 'incomplete' : 'complete';
        updateProgressUi();
        message.textContent = wasComplete ? 'Marked as incomplete.' : 'Marked as complete.';
    }
    catch (err) {
        console.error(err);
        styleProgressButton(button);
        message.textContent = 'Sorry, we could not save your progress. Please try again.';
    }
    finally {
        isSavingProgress = false;
        button.disabled = false;

        // A disabled button loses keyboard focus, so it is given back. After a 401 the button is gone, so it is skipped.
        if (button.isConnected) {
            button.focus();
        }
    }
}

// The progress control under the lesson title. It only appears when the lesson itself can be opened,
// because a lesson the student can't view can't be marked complete either.
function createProgressControl() {
    if (access.blocked || progressState === 'unavailable') {
        return null;
    }

    const wrapper = document.createElement('div');
    wrapper.className = 'progress-control';

    if (progressState === 'logged-out') {
        const link = document.createElement('a');
        link.className = 'button button-secondary';
        link.href = `login.html?${new URLSearchParams({ next: getCurrentPageAddress() })}`;
        link.textContent = 'Log in to track your progress';
        wrapper.append(link);
        return wrapper;
    }

    const button = document.createElement('button');
    button.type = 'button';
    styleProgressButton(button);

    // role="status" makes a screen reader announce the result, and it is empty until there is something to say.
    const message = document.createElement('p');
    message.className = 'progress-message';
    message.setAttribute('role', 'status');

    button.addEventListener('click', () => toggleProgress(button, message));

    wrapper.append(button, message);
    return wrapper;
}


// The subject's name on top and the topic under it, so the lesson's own title is not repeated in the panel.
function showPanel() {
    const title = document.createElement('h2');
    title.className = 'course-panel-title';
    title.textContent = context.subject_name;

    const topic = document.createElement('p');
    topic.className = 'course-panel-count';
    topic.textContent = context.topic_title;

    const links = availableSections.map((section) => {
        const link = document.createElement('a');
        link.className = 'course-panel-link';
        link.href = `content.html?subtopic=${context.id}&section=${section.key}`;
        link.dataset.section = section.key;
        link.textContent = section.label;
        return link;
    });

    panelContent.replaceChildren(title, topic, ...links);
}

function selectSection() {
    const heading = document.createElement('h1');
    heading.textContent = context.title;

    const titleRow = document.createElement('div');
    titleRow.className = 'lesson-title-row';
    titleRow.append(heading);

    // The badge only shows for a lesson the student has completed and can open.
    if (progressState === 'complete' && !access.blocked) {
        titleRow.append(createCompletedBadge());
    }

    const section = readSection();

    panel.querySelectorAll('[aria-current]').forEach((element) => element.removeAttribute('aria-current'));

    if (section === null) {
        mainArea.replaceChildren(titleRow, createMessage('No content has been added to this lesson yet.'));
        return;
    }

    panel.querySelector(`[data-section="${section.key}"]`).setAttribute('aria-current', 'page');

    const sectionTitle = document.createElement('h2');
    sectionTitle.className = 'lesson-section-title';
    sectionTitle.textContent = section.label;

    // The section's heading is passed in, so a section can name what it is showing: the video section uses the video's title.
    const body = access.blocked ? createBlockedPrompt(access.blocked) : section.render(access.lesson, sectionTitle);

    const parts = [titleRow];
    const progressControl = createProgressControl();

    if (progressControl) {
        parts.push(progressControl);
    }

    parts.push(sectionTitle, body);
    mainArea.replaceChildren(...parts);
}

function showMessage(title, text) {
    const heading = document.createElement('h1');
    heading.textContent = title;

    panelContent.replaceChildren();
    mainArea.replaceChildren(heading, createMessage(text));
}

async function loadLesson() {
    const lessonId = Number(lessonParam);

    if (!Number.isInteger(lessonId) || lessonId < 1) {
        showMessage('Lesson not found', 'No lesson was selected. Please go back and choose a lesson.');
        return;
    }

    try {
        // The details and the content don't depend on each other, so they run together.
        const [lessonDetails, lessonAccess] = await Promise.all([
            fetchJson(`${API_URL}/subtopics/${lessonId}/context`),
            fetchContent(lessonId)
        ]);

        context = lessonDetails;
        access = lessonAccess;

        // A stored token that has expired or is invalid will never work again, so it is removed.
        // A visitor with no token has nothing stored, so that case is left alone.
        if (['TOKEN_EXPIRED', 'INVALID_TOKEN'].includes(access.blocked?.code)) {
            clearToken();
        }

        progressState = await loadProgressState();

        backLink.href = `course.html?subject=${context.subject_id}&topic=${context.topic_id}`;
        backLink.textContent = `Back to ${context.topic_title}`;
        document.title = `${context.title} | ${SITE_NAME}`;

        // Each section gets its name for this lesson once, here, so the panel and the heading always agree.
        availableSections = SECTIONS
            .filter((section) => section.exists(context))
            .map((section) => ({ ...section, label: section.labelFor(context) }));

        showPanel();
        selectSection();
    }
    catch (err) {
        console.error(err);

        if (err.status === 404) {
            showMessage('Lesson not found', 'This lesson could not be found. Please go back and choose another.');
            return;
        }

        showMessage('Something went wrong', 'Sorry, we could not load this lesson. Please refresh the page or try again later.');
    }
}

// One listener for the whole panel. Choosing a section changes the address without reloading the page.
panel.addEventListener('click', (event) => {
    const link = event.target.closest('a');

    // Clicks meant for a new tab or window keep their normal behaviour.
    if (!link || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
        return;
    }

    event.preventDefault();

    if (link.href !== window.location.href) {
        window.history.pushState(null, '', link.href);
    }

    selectSection();
});

// Back and Forward change the address without a page load, so the page follows them.
window.addEventListener('popstate', () => {
    if (context) {
        selectSection();
    }
});

loadLesson();
