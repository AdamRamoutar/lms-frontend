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

// Whether this visit counts: 'logged-out' (nothing is saved), 'tracking', or 'unavailable' (progress couldn't load).
let trackingState = 'logged-out';
// The student's progress on this lesson, part by part, as GET /subtopics/:id/progress answers it. Null unless tracking.
let lessonProgress = null;
// The tracker for the video showing now. Only one video plays at a time, so there is only ever one.
let activeWatchTracker = null;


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


// ---------- Reading the student's progress ----------

function findVideoProgress(videoId) {
    return lessonProgress?.videos.find((video) => video.video_id === videoId) ?? null;
}

function isVideoDone(videoId) {
    return Boolean(findVideoProgress(videoId)?.completed_at);
}

// The line under the player. The share needed comes from the server's own numbers, so the page never repeats the rule.
function describeVideoProgress(videoId) {
    const progress = findVideoProgress(videoId);

    if (!progress || progress.duration_seconds === null) {
        return '';
    }

    if (progress.completed_at) {
        return 'Watched.';
    }

    const percentNeeded = Math.round((progress.seconds_needed / progress.duration_seconds) * 100);

    if (progress.watched_seconds === 0) {
        return `Watch at least ${percentNeeded}% of this video to complete it.`;
    }

    // Capped at 99 so a video that isn't complete never says 100%.
    const percentWatched = Math.min(99, Math.floor((progress.watched_seconds / progress.duration_seconds) * 100));

    return `${percentWatched}% watched. Watch at least ${percentNeeded}% to complete it.`;
}

function describeNotesProgress() {
    if (!lessonProgress?.notes) {
        return '';
    }

    return lessonProgress.notes.completed_at ? 'Read.' : 'Read to the end to complete the notes.';
}


// ---------- Showing the student's progress ----------

// A tick beside a finished part. The tick itself is hidden from screen readers, which hear ", completed" instead.
function showDoneMark(element, isDone, label) {
    const mark = element.querySelector('.part-done');

    if (isDone && !mark) {
        const newMark = document.createElement('span');
        newMark.className = 'part-done';
        newMark.setAttribute('aria-hidden', 'true');
        newMark.textContent = '✓';
        element.append(newMark);
    }

    if (!isDone && mark) {
        mark.remove();
    }

    if (isDone) {
        element.setAttribute('aria-label', `${label}, completed`);
    }
    else {
        element.removeAttribute('aria-label');
    }
}

function createCompletedBadge() {
    const badge = document.createElement('span');
    badge.className = 'badge badge-complete';
    badge.textContent = 'Completed';
    return badge;
}

// The one place that brings every progress mark on the page in line with lessonProgress: the badge, the panel's ticks,
// the video list's ticks and the progress lines. Any change to lessonProgress is followed by a call to this.
function refreshProgressUi() {
    const titleRow = mainArea.querySelector('.lesson-title-row');

    if (titleRow) {
        const badge = titleRow.querySelector('.badge-complete');
        const isComplete = Boolean(lessonProgress?.lesson_completed_at);

        if (isComplete && !badge) {
            titleRow.append(createCompletedBadge());
        }

        if (!isComplete && badge) {
            badge.remove();
        }
    }

    availableSections.forEach((section) => {
        const link = panel.querySelector(`[data-section="${section.key}"]`);

        if (link) {
            showDoneMark(link, section.isDone(lessonProgress), section.label);
        }
    });

    mainArea.querySelectorAll('.video-picker button[data-video-id]').forEach((button) => {
        showDoneMark(button, isVideoDone(Number(button.dataset.videoId)), button.dataset.label);
    });

    mainArea.querySelectorAll('.video-progress[data-video-id]').forEach((line) => {
        line.textContent = describeVideoProgress(Number(line.dataset.videoId));
    });

    const notesLine = mainArea.querySelector('.notes-progress');

    if (notesLine) {
        notesLine.textContent = describeNotesProgress();
    }
}

// Says something in the status line under the title. role="status" makes a screen reader announce it.
function announce(text) {
    const message = mainArea.querySelector('.progress-control [role="status"]');

    if (message) {
        message.textContent = text;
    }
}

// Every server answer carries the lesson's completion, so this is where "Lesson complete" is noticed, once.
function applyLessonCompletion(completedAt) {
    const wasComplete = Boolean(lessonProgress.lesson_completed_at);

    lessonProgress.lesson_completed_at = completedAt;
    refreshProgressUi();

    if (!wasComplete && completedAt) {
        announce('Lesson complete. Well done!');
    }
}

function applyVideoUpdate(update) {
    // The login can be lost while a report is on its way, and then there is nothing left to update.
    if (!lessonProgress) {
        return;
    }

    const video = findVideoProgress(update.video_id);
    const wasDone = Boolean(video?.completed_at);

    if (video) {
        video.watched_seconds = update.watched_seconds;
        video.completed_at = update.completed_at;
    }

    if (!wasDone && update.completed_at) {
        announce('Video complete.');
    }

    applyLessonCompletion(update.lesson_completed_at);
}

// The stored login stopped working while the student was on the page. The lesson stays, with a login link in place
// of the progress line, and nothing more is sent.
function handleLoginLost() {
    activeWatchTracker?.stop({ sendLast: false });
    activeWatchTracker = null;
    clearToken();
    trackingState = 'logged-out';
    lessonProgress = null;

    const control = mainArea.querySelector('.progress-control');
    const replacement = createProgressControl();

    if (control && replacement) {
        control.replaceWith(replacement);
    }

    refreshProgressUi();
}


// ---------- Tracking videos and notes ----------

// Sends the last seconds of the video that was showing, and stops following it.
function stopWatching() {
    activeWatchTracker?.stop();
    activeWatchTracker = null;
}

function startWatching(iframe, videoId, line) {
    // The student may have picked another video or section in the moment before this ran.
    if (trackingState !== 'tracking' || !iframe.isConnected) {
        return;
    }

    if (!canTrackVideos()) {
        line.textContent = 'Your progress on this video cannot be saved right now.';
        return;
    }

    let tracker;

    // Progress is secondary: if Player.js can't attach to the player, the video still shows and plays, it just isn't counted.
    try {
        tracker = createWatchTracker(iframe, videoId, {
            onUpdate: applyVideoUpdate,
            onStop: (reason) => {
                if (activeWatchTracker === tracker) {
                    activeWatchTracker = null;
                }

                if (reason === 'login') {
                    handleLoginLost();
                    return;
                }

                if (line.isConnected) {
                    line.textContent = 'Your progress on this video cannot be saved right now.';
                }
            }
        });
    }
    catch (err) {
        console.error(err);
        line.textContent = 'Your progress on this video cannot be saved right now.';
        return;
    }

    activeWatchTracker = tracker;
}

// Notes count when the student reaches the end and the server agrees enough time has passed since they were opened.
// endMarker is an invisible line after the last word: when it scrolls into view, the end has been reached.
// Leaving the notes (another section, another page) removes the marker, which quietly ends all of this.
function watchNotes(endMarker, line) {
    let isOpen = false;
    let hasReachedEnd = false;
    let isSending = false;

    function showProblem() {
        if (line.isConnected) {
            line.textContent = 'Your progress on these notes cannot be saved right now.';
        }
    }

    async function tryFinish() {
        if (!endMarker.isConnected || !isOpen || !hasReachedEnd || isSending || !lessonProgress) {
            return;
        }

        isSending = true;

        try {
            const result = await postProgress(`/subtopics/${context.id}/notes/read`);

            if (result.ok) {
                lessonProgress.notes.completed_at = result.data.completed_at;
                announce('Notes complete.');
                applyLessonCompletion(result.data.lesson_completed_at);
                return;
            }

            // Not open long enough yet. The server says how long is left, so it asks again then, without a sound.
            if (result.status === 409 && result.data.code === 'NOTES_TOO_SOON') {
                const waitSeconds = Number(result.data.seconds_left) || 1;
                setTimeout(tryFinish, (waitSeconds + 1) * 1000);
                return;
            }

            if (result.status === 401) {
                handleLoginLost();
                return;
            }

            showProblem();
        }
        catch (err) {
            console.error(err);
            showProblem();
        }
        finally {
            isSending = false;
        }
    }

    const observer = new IntersectionObserver((entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
            hasReachedEnd = true;
            observer.disconnect();
            tryFinish();
        }
    });

    observer.observe(endMarker);

    // Opening starts the server's clock. Each visit to the notes restarts it until they are finished.
    postProgress(`/subtopics/${context.id}/notes/open`)
        .then((result) => {
            if (result.ok) {
                isOpen = true;

                if (lessonProgress && result.data.completed_at) {
                    lessonProgress.notes.completed_at = result.data.completed_at;
                    refreshProgressUi();
                    observer.disconnect();
                    return;
                }

                tryFinish();
                return;
            }

            if (result.status === 401) {
                observer.disconnect();
                handleLoginLost();
                return;
            }

            observer.disconnect();
            showProblem();
        })
        .catch((err) => {
            console.error(err);
            observer.disconnect();
            showProblem();
        });
}


// ---------- The lesson's sections ----------

// The lesson's video section: one player inside the page, and, when there are several videos, a list to switch between them.
// The heading above the player names the video that's showing. Switching replaces the player, which also stops the one playing,
// and its last seconds are sent before the new one starts.
function renderVideo(lesson, heading) {
    const videos = lesson.videos;

    if (videos.length === 0) {
        return createMessage('No video has been added to this lesson yet.');
    }

    // A video's own title, or a number. A lesson's only video, with no title, is just "Video".
    const nameOf = (video, index) => video.title?.trim() || (videos.length === 1 ? 'Video' : `Video ${index + 1}`);

    const section = document.createElement('div');
    section.className = 'lesson-video';

    // The player goes here. Only this part changes when another video is picked.
    const stage = document.createElement('div');
    stage.className = 'video-stage';

    // How much of the showing video is watched. It stays empty for a visitor whose progress isn't tracked.
    const progressLine = document.createElement('p');
    progressLine.className = 'video-progress';

    section.append(stage, progressLine);

    const pickerButtons = [];

    function show(index) {
        const video = videos[index];
        const name = nameOf(video, index);

        stopWatching();
        heading.textContent = name;
        progressLine.dataset.videoId = video.id;
        progressLine.textContent = describeVideoProgress(video.id);

        // Every video is a Bunny video. The "not available" message only appears if an address fails the safety check.
        if (video.embed_url && isSafeEmbedUrl(video.embed_url)) {
            const frame = createPlayer(video, name);
            stage.replaceChildren(frame);

            // Player.js talks to the player through the iframe's window, which only exists once the iframe is in the page.
            // On the first draw this section isn't in the page yet (selectSection adds it straight after), so the tracker
            // starts a moment later, once the current code has finished.
            queueMicrotask(() => startWatching(frame.querySelector('iframe'), video.id, progressLine));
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
            const label = `${index + 1}. ${nameOf(video, index)}`;

            const item = document.createElement('li');
            const button = document.createElement('button');
            button.type = 'button';
            button.textContent = label;
            // The video and its label are kept on the button, so refreshProgressUi can tick it later.
            button.dataset.videoId = video.id;
            button.dataset.label = label;
            showDoneMark(button, isVideoDone(video.id), label);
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
    const section = document.createElement('div');
    section.className = 'lesson-notes';

    // The notes' marks (headings, lists, bold, maths) become elements here. See notes-format.js.
    const notes = formatNotes(lesson.note_content);
    notes.classList.add('lesson-notes-text');
    section.append(notes);

    if (trackingState !== 'tracking' || !lessonProgress?.notes) {
        return section;
    }

    const endMarker = document.createElement('div');
    endMarker.className = 'notes-end';
    endMarker.setAttribute('aria-hidden', 'true');

    const line = document.createElement('p');
    line.className = 'notes-progress';
    line.textContent = describeNotesProgress();

    section.append(endMarker, line);

    if (!lessonProgress.notes.completed_at) {
        watchNotes(endMarker, line);
    }

    return section;
}

// Each section is described once here. Adding one later, such as practice, is one more entry.
// labelFor gives the section's name for this lesson: a lesson with several videos says "Videos".
// isDone says whether the student has finished that part, from the progress the server sent.
const SECTIONS = [
    {
        key: 'video',
        labelFor: (details) => (details.video_count > 1 ? 'Videos' : 'Video'),
        exists: (details) => details.has_video,
        isDone: (progress) => Boolean(progress)
            && progress.videos.length > 0
            && progress.videos.every((video) => video.completed_at),
        render: renderVideo
    },
    {
        key: 'notes',
        labelFor: () => 'Notes',
        exists: (details) => details.has_notes,
        isDone: (progress) => Boolean(progress?.notes?.completed_at),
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

// The student's progress on this lesson, part by part. Progress is secondary, so a failure here never stops the lesson:
// it just means this visit isn't counted.
async function loadLessonProgress() {
    if (!isLoggedIn()) {
        return { state: 'logged-out', progress: null };
    }

    try {
        const response = await fetch(`${API_URL}/subtopics/${context.id}/progress`, { headers: buildRequestHeaders() });

        // The stored token is no longer good, so the student is treated as logged out.
        if (response.status === 401) {
            clearToken();
            return { state: 'logged-out', progress: null };
        }

        if (!response.ok) {
            return { state: 'unavailable', progress: null };
        }

        return { state: 'tracking', progress: await response.json() };
    }
    catch (err) {
        console.error(err);
        return { state: 'unavailable', progress: null };
    }
}

// The line under the lesson title. It only appears when the lesson itself can be opened.
// Tracking: an empty status line, filled by announce() when a part or the lesson is completed.
// Logged out: a login link. Unavailable: a short note that this visit won't be counted.
function createProgressControl() {
    if (access.blocked) {
        return null;
    }

    const wrapper = document.createElement('div');
    wrapper.className = 'progress-control';

    if (trackingState === 'logged-out') {
        const link = document.createElement('a');
        link.className = 'button button-secondary';
        link.href = `login.html?${new URLSearchParams({ next: getCurrentPageAddress() })}`;
        link.textContent = 'Log in to track your progress';
        wrapper.append(link);
        return wrapper;
    }

    const message = document.createElement('p');
    message.className = 'progress-message';

    if (trackingState === 'unavailable') {
        message.textContent = 'Your progress could not be loaded, so this visit will not be counted. Refresh the page to try again.';
    }
    else {
        message.setAttribute('role', 'status');
    }

    wrapper.append(message);
    return wrapper;
}


// ---------- The page ----------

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
    // The video that was showing sends its last seconds before the page changes.
    stopWatching();

    const heading = document.createElement('h1');
    heading.textContent = context.title;

    const titleRow = document.createElement('div');
    titleRow.className = 'lesson-title-row';
    titleRow.append(heading);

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

    // The badge and the ticks are drawn by the same function that updates them later, so they always agree.
    refreshProgressUi();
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

        // A lesson the student can't open isn't tracked, so its progress isn't asked for.
        if (!access.blocked) {
            const loaded = await loadLessonProgress();
            trackingState = loaded.state;
            lessonProgress = loaded.progress;
        }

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