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
// The quiz section, built the first time it's opened and kept for this visit, so a student who looks back at the notes
// mid-quiz comes back to the same question. Null until then.
let quizView = null;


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


// ---------- The quiz ----------

// The server marks every answer, and the right answers only arrive after an answer is checked (see QUIZ_PLAN.md, Routes).
// Logged in, each answer is saved as it's checked. Logged out on a free lesson ("try mode"), the page keeps the score
// itself and nothing is saved.

// The longest answer a student can type. It mirrors the server's QUIZ_TYPED_ANSWER_MAX_LENGTH, which checks again.
const QUIZ_TYPED_ANSWER_MAX_LENGTH = 200;
const QUIZ_OPTION_LETTERS = 'ABCDEF';
const QUIZ_NETWORK_MESSAGE = 'We couldn\'t reach Carivo. Check your connection and try again.';
const QUIZ_SERVER_MESSAGE = 'Something went wrong. Please try again.';
const QUIZ_EMPTY_MESSAGE = 'This quiz has no questions right now.';

// A question or an explanation, drawn like the notes (maths, bold, italic, lists). See notes-format.js.
function createQuizText(text, className) {
    const formatted = formatNotes(text);
    formatted.classList.add('lesson-notes-text', className);
    return formatted;
}

function describeScore(score) {
    return `${score.percent}% (${score.score} of ${score.question_count})`;
}

function describeQuestionCount(count) {
    return count === 1 ? '1 question.' : `${count} questions.`;
}

function createQuizButton(text, className = 'button') {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = className;
    button.textContent = text;
    return button;
}

function createQuizActions(...buttons) {
    const actions = document.createElement('div');
    actions.className = 'lesson-quiz-actions';
    actions.append(...buttons);
    return actions;
}

// The login page sends the student back to this lesson's quiz, not just the lesson.
function createQuizLoginLink(text) {
    const next = `content.html?${new URLSearchParams({ subtopic: context.id, section: 'quiz' })}`;

    const link = document.createElement('a');
    link.className = 'button button-secondary';
    link.href = `login.html?${new URLSearchParams({ next })}`;
    link.textContent = text;
    return link;
}

// The accepted answers of a short answer question, each in its own item, so an answer like 1,000 can't be confused
// with a list. They're plain text, because they're written the way a student types them, never as maths.
function createAcceptedAnswers(answers) {
    const wrapper = document.createElement('div');
    wrapper.className = 'lesson-quiz-answers';

    const label = document.createElement('p');
    label.className = 'lesson-quiz-part-label';
    label.textContent = answers.length === 1 ? 'Accepted answer' : 'Accepted answers';

    const list = document.createElement('ul');
    // Removing the list markers in CSS makes Safari drop the list meaning, so it's restored here.
    list.setAttribute('role', 'list');

    answers.forEach((answer) => {
        const item = document.createElement('li');
        item.textContent = answer;
        list.append(item);
    });

    wrapper.append(label, list);
    return wrapper;
}

function createExplanation(explanation) {
    const wrapper = document.createElement('div');
    wrapper.className = 'lesson-quiz-explanation';

    const label = document.createElement('p');
    label.className = 'lesson-quiz-part-label';
    label.textContent = 'Why';

    wrapper.append(label, createQuizText(explanation, 'lesson-quiz-explanation-text'));
    return wrapper;
}

// One option: a radio button, its letter, and its text. formatInlineNotes is used because a label can only hold
// inline content. The option's id is kept on the label, so the right and wrong marks can find it after checking.
function createOptionChoice(question, option, index) {
    const label = document.createElement('label');
    label.className = 'lesson-quiz-option';
    label.dataset.optionId = option.id;

    const input = document.createElement('input');
    input.type = 'radio';
    input.name = `quiz-question-${question.id}`;
    input.value = option.id;

    const letter = document.createElement('span');
    letter.className = 'lesson-quiz-letter';
    letter.textContent = QUIZ_OPTION_LETTERS[index];

    const text = formatInlineNotes(option.text);
    text.classList.add('lesson-quiz-option-text');

    label.append(input, letter, text);
    return label;
}

// The words beside an option after checking, so right and wrong never depend on colour alone.
function markOption(label, className, text) {
    const mark = document.createElement('span');
    mark.className = 'lesson-quiz-mark';
    mark.textContent = text;

    label.classList.add(className);
    label.append(mark);
}

// The start screen's facts. Answers { ok, status, data } like postProgress, and only a network failure throws.
async function fetchQuizSummary() {
    const response = await fetch(`${API_URL}/subtopics/${context.id}/quiz`, { headers: buildRequestHeaders() });
    const data = await response.json().catch(() => ({}));

    return { ok: response.ok, status: response.status, data };
}

// The whole quiz: one element whose screen changes (start, a question, the score). Everything it remembers lives here.
function createQuiz() {
    const element = document.createElement('div');
    element.className = 'lesson-quiz';

    // Notices that aren't part of one screen ("That question was removed..."). role="status" has them read out.
    const notice = document.createElement('p');
    notice.className = 'lesson-quiz-notice';
    notice.setAttribute('role', 'status');

    // Only one screen shows at a time. Each one replaces the last.
    const screen = document.createElement('div');
    screen.className = 'lesson-quiz-screen';
    // So focus can be put on the screen itself when it has no button (see focusScreen).
    screen.tabIndex = -1;

    element.append(notice, screen);

    let mode = null;           // 'saved' or 'try', as the server says
    let attemptId = null;      // saved mode only
    let questions = [];        // this run's questions, in this attempt's order. Each has `result` once answered.
    let currentIndex = 0;
    // Saved mode: true when the server counted a different number of questions than the page has (one was deleted
    // further on), so the next step asks the server for the attempt as it is now.
    let countsAreStale = false;
    // The finish sent straight after the last answer: a promise of its answer, or of null if it couldn't be sent.
    let finishRequest = null;

    function setNotice(text) {
        notice.textContent = text;
    }

    function showScreen(...parts) {
        screen.replaceChildren(...parts);
    }

    function showQuizProblem(text, retry) {
        const parts = [createMessage(text)];

        if (retry) {
            const button = createQuizButton('Try again');
            button.addEventListener('click', retry);
            parts.push(createQuizActions(button));
        }

        showScreen(...parts);
    }

    function showUnavailable() {
        setNotice('');
        showScreen(createMessage('This quiz is no longer available.'));
    }

    function showLoginEnded() {
        setNotice('');

        const text = mode === 'saved'
            ? 'Your login has ended. Log in again to carry on: your answers so far are saved.'
            : 'Your login has ended. Please log in again.';

        showScreen(createMessage(text), createQuizActions(createQuizLoginLink('Log in again')));
    }

    // Runs one request from a button. The button is disabled and says what's happening until the answer arrives,
    // so a double click can't send twice. Returns the answer, or null after a network failure (already explained).
    async function sendFromButton(button, busyText, request) {
        const idleText = button.textContent;
        button.disabled = true;
        button.textContent = busyText;

        try {
            return await request();
        }
        catch (err) {
            console.error(err);
            setNotice(QUIZ_NETWORK_MESSAGE);
            return null;
        }
        finally {
            button.disabled = false;
            button.textContent = idleText;
        }
    }

    // The one place a refusal that isn't about the question on screen becomes an action. `retry` is given when there's
    // no screen to stay on (the quiz was loading), so the problem gets its own Try again button.
    function handleQuizRefusal(result, retry = null) {
        const code = result.data?.code;

        // The login stopped working. In try mode a bad token turned up (a login in another tab), so the start screen
        // is loaded again. In saved mode the student is told, rather than dropped into try mode without noticing.
        if (result.status === 401) {
            handleLoginLost();

            if (mode === 'try') {
                loadSummary();
                return;
            }

            showLoginEnded();
            return;
        }

        if (code === 'QUIZ_EMPTY') {
            setNotice('');
            showScreen(createMessage(QUIZ_EMPTY_MESSAGE));
            return;
        }

        if (code === 'QUIZ_ATTEMPT_NOT_FOUND') {
            loadSummary('That attempt was closed. Perhaps it was started over in another tab.');
            return;
        }

        if (code === 'QUIZ_ATTEMPT_FINISHED') {
            loadSummary('That attempt was already finished, perhaps in another tab.');
            return;
        }

        if (code === 'QUIZ_ATTEMPT_EXPIRED') {
            loadSummary('This attempt was started more than 7 days ago, so it has closed. Start a new one.');
            return;
        }

        // A visitor in try mode logged in somewhere, on a lesson that isn't free: the start screen now opens saved mode.
        if (code === 'QUIZ_ATTEMPT_NEEDED') {
            loadSummary();
            return;
        }

        if (code === 'QUIZ_QUESTION_NOT_IN_ATTEMPT') {
            resync('Your quiz was brought up to date.');
            return;
        }

        if (code === 'QUIZ_NOT_ALL_ANSWERED') {
            const left = Number(result.data.unanswered_count) || 1;
            resync(left === 1 ? '1 question still needs an answer.' : `${left} questions still need an answer.`);
            return;
        }

        // The lesson was unpublished or deleted.
        if (result.status === 404) {
            showUnavailable();
            return;
        }

        if (retry) {
            showQuizProblem(QUIZ_SERVER_MESSAGE, retry);
            return;
        }

        setNotice(QUIZ_SERVER_MESSAGE);
    }

    // ----- The start screen -----

    // focusStart moves focus to the screen once it's drawn (after Leave quiz, whose button is gone by then), so
    // keyboard and screen reader users aren't left on nothing.
    async function loadSummary(noticeText = '', { focusStart = false } = {}) {
        setNotice(noticeText);
        showScreen(createMessage('Loading the quiz...'));

        let result;

        try {
            result = await fetchQuizSummary();
        }
        catch (err) {
            console.error(err);
        }

        if (result === undefined) {
            showQuizProblem('We couldn\'t load the quiz. Check your connection and try again.', () => loadSummary());
        }
        else if (result.ok) {
            showStart(result.data);
        }
        else {
            handleQuizRefusal(result, () => loadSummary());
        }

        if (focusStart) {
            focusScreen();
        }
    }

    // The screen's first button or link (such as Carry on), or the screen itself when it has none.
    function focusScreen() {
        (screen.querySelector('button, a') ?? screen).focus();
    }

    function showStart(summary) {
        mode = summary.mode;

        if (summary.question_count === 0) {
            showScreen(createMessage(QUIZ_EMPTY_MESSAGE));
            return;
        }

        const parts = [];

        if (mode === 'try') {
            parts.push(createMessage(`${describeQuestionCount(summary.question_count)} Try the quiz: your answers are marked, `
                + 'but nothing is saved, so leaving or refreshing the page starts again.'));
        }
        else {
            parts.push(createMessage(describeQuestionCount(summary.question_count)));

            const attempts = summary.attempt_count;
            parts.push(createMessage(summary.best
                ? `Best score: ${describeScore(summary.best)}. Taken ${attempts} ${attempts === 1 ? 'time' : 'times'}.`
                : 'No score yet.'));
        }

        const open = summary.open_attempt;
        const actions = createQuizActions();

        if (open && open.answered_count >= open.question_count) {
            // Every question was answered, but the score never arrived (the finish failed last time).
            parts.push(createMessage('You\'ve answered every question.'));
            const scoreButton = createQuizButton('See your score');
            scoreButton.addEventListener('click', () => startQuiz(false, scoreButton));
            actions.append(scoreButton);
        }
        else if (open) {
            parts.push(createMessage(`You have a quiz in progress: ${open.answered_count} of ${open.question_count} answered.`));

            const carryOnButton = createQuizButton('Carry on');
            carryOnButton.addEventListener('click', () => startQuiz(false, carryOnButton));

            const startOverButton = createQuizButton('Start over', 'button button-secondary');
            startOverButton.addEventListener('click', () => askToConfirm(actions, startOverButton, {
                question: 'Start over? Your answers so far won\'t count.',
                yesText: 'Yes, start over',
                onYes: (yesButton) => startQuiz(true, yesButton)
            }));

            actions.append(carryOnButton, startOverButton);
        }
        else {
            const startButton = createQuizButton('Start quiz');
            startButton.addEventListener('click', () => startQuiz(false, startButton));
            actions.append(startButton);
        }

        parts.push(actions);

        if (mode === 'try') {
            parts.push(createQuizActions(createQuizLoginLink('Log in to keep your scores')));
        }

        showScreen(...parts);
    }

    // Asks before throwing answers away (Start over, and Leave in try mode), in place of the buttons. Focus goes to
    // Keep going, the safe choice, and Escape means the same. Keep going puts the buttons back as they were and
    // returns focus to the one that asked. onYes gets the Yes button, so it can show that it's busy.
    function askToConfirm(actions, askingButton, { question, yesText, onYes }) {
        const buttonsBefore = [...actions.children];

        const box = document.createElement('div');
        box.className = 'lesson-quiz-confirm';

        const yesButton = createQuizButton(yesText, 'button button-secondary button-danger');
        const keepButton = createQuizButton('Keep going', 'button button-secondary');

        function keepGoing() {
            actions.replaceChildren(...buttonsBefore);
            askingButton.focus();
        }

        yesButton.addEventListener('click', () => onYes(yesButton));
        keepButton.addEventListener('click', keepGoing);

        box.addEventListener('keydown', (event) => {
            if (event.key === 'Escape') {
                keepGoing();
            }
        });

        box.append(createMessage(question), createQuizActions(yesButton, keepButton));
        actions.replaceChildren(box);
        keepButton.focus();
    }

    // Leaving goes back to the start screen. In saved mode every checked answer is already saved, so the start screen
    // offers Carry on and nothing needs asking. In try mode nothing is saved, so it asks first.
    function leaveQuiz(view) {
        if (mode === 'saved') {
            loadSummary('', { focusStart: true });
            return;
        }

        askToConfirm(view.actions, view.leaveButton, {
            question: 'Leave? Your answers in this try won\'t be kept.',
            yesText: 'Yes, leave',
            onYes: () => loadSummary('', { focusStart: true })
        });
    }

    // Start resumes the open attempt, or begins a new one with the questions shuffled. restart closes the open one first.
    async function startQuiz(restart, button) {
        setNotice('');

        const result = await sendFromButton(button, 'Starting...', () => postProgress(
            `/subtopics/${context.id}/quiz/start`,
            restart ? { restart: true } : {}
        ));

        if (result === null) {
            return;
        }

        if (!result.ok) {
            handleQuizRefusal(result);
            return;
        }

        beginRun(result.data, '');
    }

    // Asks the server for the attempt as it is now (Start resumes it), then carries on from the first unanswered
    // question. Used when the page's copy and the server's no longer agree.
    async function resync(noticeText) {
        setNotice(noticeText);
        showScreen(createMessage('Updating your quiz...'));

        let result;

        try {
            result = await postProgress(`/subtopics/${context.id}/quiz/start`, {});
        }
        catch (err) {
            console.error(err);
            showQuizProblem(QUIZ_NETWORK_MESSAGE, () => resync(noticeText));
            return;
        }

        if (!result.ok) {
            handleQuizRefusal(result, () => resync(noticeText));
            return;
        }

        beginRun(result.data, noticeText);
    }

    function beginRun(data, noticeText) {
        mode = data.mode;
        attemptId = data.attempt?.id ?? null;
        questions = data.questions;
        countsAreStale = false;
        finishRequest = null;
        setNotice(noticeText);

        if (questions.length === 0) {
            showScreen(createMessage(QUIZ_EMPTY_MESSAGE));
            return;
        }

        goToFirstUnanswered();
    }

    // Questions answered earlier in this attempt (before a refresh) are skipped: their marks are already saved.
    function goToFirstUnanswered() {
        const index = questions.findIndex((question) => !question.result);

        if (index !== -1) {
            showQuestion(index);
            return;
        }

        if (mode === 'saved') {
            showAllAnswered();
            return;
        }

        showFinish(buildTryResult());
    }

    // ----- One question -----

    function showQuestion(index) {
        currentIndex = index;
        const question = questions[index];
        const answeredCount = questions.filter((item) => item.result).length;

        // tabindex -1 lets focus move here, so keyboard and screen reader users start at the new question.
        const heading = document.createElement('h3');
        heading.className = 'lesson-quiz-heading';
        heading.tabIndex = -1;
        heading.textContent = `Question ${index + 1} of ${questions.length}`;

        const bar = document.createElement('progress');
        bar.className = 'lesson-quiz-bar';
        bar.max = questions.length;
        bar.value = answeredCount;
        bar.setAttribute('aria-label', 'Questions answered');

        const prompt = createQuizText(question.prompt, 'lesson-quiz-prompt');
        prompt.id = `quiz-prompt-${question.id}`;

        // The form makes Enter press Check, in the answer box or on an option.
        const form = document.createElement('form');
        form.className = 'lesson-quiz-form';
        form.id = `quiz-form-${question.id}`;
        form.noValidate = true;

        const problem = document.createElement('p');
        problem.className = 'lesson-quiz-problem';
        problem.id = `quiz-problem-${question.id}`;

        const view = { question, form, problem, bar, input: null, isAnswered: false };

        if (question.kind === 'choice') {
            // The fieldset is named by the question, so a screen reader says it when the options are reached.
            const options = document.createElement('fieldset');
            options.className = 'lesson-quiz-options';
            options.setAttribute('aria-labelledby', prompt.id);
            options.setAttribute('aria-describedby', problem.id);
            question.options.forEach((option, optionIndex) => {
                options.append(createOptionChoice(question, option, optionIndex));
            });
            form.append(options);
        }
        else {
            const fieldId = `quiz-answer-${question.id}`;

            const label = document.createElement('label');
            label.htmlFor = fieldId;
            label.textContent = 'Your answer';

            const input = document.createElement('input');
            input.type = 'text';
            input.id = fieldId;
            input.maxLength = QUIZ_TYPED_ANSWER_MAX_LENGTH;
            // Answers are marked exactly as typed, so the phone shouldn't change them.
            input.autocomplete = 'off';
            input.setAttribute('autocapitalize', 'off');
            input.spellcheck = false;

            const hint = document.createElement('small');
            hint.id = `${fieldId}-hint`;
            hint.textContent = 'Type a number or a word. Fractions can be typed like 1/2.';

            input.setAttribute('aria-describedby', `${hint.id} ${problem.id}`);

            const field = document.createElement('div');
            field.className = 'form-field lesson-quiz-field';
            field.append(label, input, hint);
            form.append(field);
            view.input = input;
        }

        form.append(problem);

        // Filled in once the answer is checked. It's in the page from the start, so a screen reader reads out the result.
        const feedback = document.createElement('div');
        feedback.className = 'lesson-quiz-feedback';
        feedback.setAttribute('role', 'status');
        view.feedback = feedback;

        // Check sits in the row under the feedback, beside Leave quiz, and Next takes its place after checking.
        // The row is outside the form, so the `form` attribute ties Check to it: Enter in the form still presses it.
        // Being outside the feedback also keeps the buttons' names out of what's read out as the result.
        const checkButton = document.createElement('button');
        checkButton.type = 'submit';
        checkButton.className = 'button';
        checkButton.textContent = 'Check';
        checkButton.setAttribute('form', form.id);
        view.checkButton = checkButton;

        const leaveButton = createQuizButton('Leave quiz', 'button button-secondary');
        leaveButton.addEventListener('click', () => leaveQuiz(view));
        view.leaveButton = leaveButton;

        const actions = createQuizActions(checkButton, leaveButton);
        view.actions = actions;

        form.addEventListener('input', () => clearFieldProblem(view));
        form.addEventListener('submit', (event) => {
            event.preventDefault();
            checkAnswer(view);
        });

        showScreen(heading, bar, prompt, form, feedback, actions);
        heading.focus();
    }

    function showFieldProblem(view, text) {
        view.problem.textContent = text;

        if (view.input) {
            view.input.setAttribute('aria-invalid', 'true');
            view.input.focus();
            return;
        }

        view.form.querySelector('input[type="radio"]')?.focus();
    }

    function clearFieldProblem(view) {
        view.problem.textContent = '';
        view.input?.removeAttribute('aria-invalid');
    }

    // The answer to send, or the problem to show. The obvious mistakes cost no request.
    function readAnswer(view) {
        const questionId = view.question.id;

        if (view.question.kind === 'choice') {
            const chosen = view.form.querySelector('input[type="radio"]:checked');

            return chosen
                ? { body: { question_id: questionId, option_id: Number(chosen.value) } }
                : { problem: 'Choose an answer: click one, or use the arrow keys or Space.' };
        }

        const typed = view.input.value.trim();

        return typed === ''
            ? { problem: 'Type an answer.' }
            : { body: { question_id: questionId, answer: typed } };
    }

    async function checkAnswer(view) {
        // Check is only pressable while it shows. While "Leave?" is asked in its place, Enter in a short answer box
        // still submits the form (a form with one text box does that even without a button), so that is ignored.
        if (view.isAnswered || !view.checkButton.isConnected) {
            return;
        }

        const answer = readAnswer(view);

        if (answer.problem) {
            showFieldProblem(view, answer.problem);
            return;
        }

        clearFieldProblem(view);
        setNotice('');

        // Saved mode stores right or wrong in the attempt. Try mode only marks, and saves nothing.
        const path = mode === 'saved' ? `/quiz-attempts/${attemptId}/answers` : `/subtopics/${context.id}/quiz/check`;

        // Leaving while an answer is on its way would draw its result on a screen that's gone, so it waits.
        view.leaveButton.disabled = true;
        const result = await sendFromButton(view.checkButton, 'Checking...', () => postProgress(path, answer.body));
        view.leaveButton.disabled = false;

        if (result === null) {
            return;
        }

        if (result.ok) {
            recordAnswer(view, result.data, answer.body.option_id ?? null);
            return;
        }

        handleAnswerRefusal(view, result);
    }

    function recordAnswer(view, data, chosenOptionId) {
        const reveal = {
            is_correct: data.is_correct,
            correct_option_id: data.correct_option_id,
            accepted_answers: data.accepted_answers,
            explanation: data.explanation
        };

        view.question.result = reveal;

        if (mode === 'saved') {
            countsAreStale = data.question_count !== questions.length;

            // An attempt only gets a score when it's finished, so the finish goes straight after the last answer.
            if (data.answered_count === data.question_count) {
                startFinishing();
            }
        }

        showReveal(view, reveal, chosenOptionId);
    }

    // The refusals that are about the question on screen. The rest go to handleQuizRefusal.
    function handleAnswerRefusal(view, result) {
        const code = result.data?.code;

        // The teacher edited the question since it was loaded. Its options have new ids, so it's drawn again to answer.
        if (code === 'QUIZ_QUESTION_CHANGED' && result.data.question) {
            questions[currentIndex] = { ...result.data.question, result: null };
            showQuestion(currentIndex);
            setNotice('This question was just updated. Please read it again.');
            return;
        }

        if (code === 'QUIZ_QUESTION_REMOVED') {
            removeCurrentQuestion();
            return;
        }

        // Answered already (in another tab). The first answer counts, and the server doesn't know which option it was,
        // so only the right answer is marked.
        if (code === 'QUIZ_ALREADY_ANSWERED' && result.data.result) {
            view.question.result = result.data.result;
            showReveal(view, result.data.result, null);
            setNotice('You\'d already answered this question, so your first answer counts.');
            return;
        }

        // A problem with the answer itself (such as one that's too long) is shown at the answer. In saved mode, a
        // problem with a chosen option means the page's copy is out of date, so it's brought up to date.
        if (result.status === 400 && !result.data?.code) {
            if (view.question.kind === 'short' || mode === 'try') {
                showFieldProblem(view, result.data.error || QUIZ_SERVER_MESSAGE);
                return;
            }

            resync('Your quiz was brought up to date.');
            return;
        }

        // In try mode a 404 without a code is either the lesson or the question gone. The start screen's request tells which.
        if (result.status === 404 && !result.data?.code && mode === 'try') {
            handleTryNotFound();
            return;
        }

        handleQuizRefusal(result);
    }

    async function handleTryNotFound() {
        let summary;

        try {
            summary = await fetchQuizSummary();
        }
        catch (err) {
            console.error(err);
            setNotice(QUIZ_NETWORK_MESSAGE);
            return;
        }

        if (summary.status === 404) {
            showUnavailable();
            return;
        }

        removeCurrentQuestion();
    }

    // The teacher deleted the question on screen. It doesn't count, so the quiz carries on without it.
    function removeCurrentQuestion() {
        questions.splice(currentIndex, 1);
        setNotice('That question was removed by your teacher, so it won\'t count.');

        if (questions.length === 0) {
            showScreen(createMessage(QUIZ_EMPTY_MESSAGE));
            return;
        }

        goToFirstUnanswered();
    }

    // ----- After checking -----

    function showReveal(view, reveal, chosenOptionId) {
        view.isAnswered = true;
        view.bar.value = questions.filter((item) => item.result).length;

        const { question } = view;
        const parts = [];

        const verdict = document.createElement('p');
        verdict.className = 'lesson-quiz-verdict';
        verdict.textContent = reveal.is_correct ? 'Right!' : 'Not quite.';
        parts.push(verdict);

        if (question.kind === 'choice') {
            view.form.querySelectorAll('input[type="radio"]').forEach((input) => {
                input.disabled = true;
            });

            view.form.querySelectorAll('.lesson-quiz-option').forEach((label) => {
                const optionId = Number(label.dataset.optionId);

                if (optionId === reveal.correct_option_id) {
                    markOption(label, 'is-right', '✓ Right answer');
                }
                else if (optionId === chosenOptionId) {
                    markOption(label, 'is-wrong', '✗ Your answer');
                }
            });

            // Said in words too, for anyone who can't see the marks.
            const rightIndex = question.options.findIndex((option) => option.id === reveal.correct_option_id);

            if (!reveal.is_correct && rightIndex !== -1) {
                parts.push(createMessage(`The right answer is ${QUIZ_OPTION_LETTERS[rightIndex]}.`));
            }
        }
        else {
            view.input.readOnly = true;
            parts.push(createAcceptedAnswers(reveal.accepted_answers));
        }

        if (reveal.explanation) {
            parts.push(createExplanation(reveal.explanation));
        }

        view.feedback.classList.add(reveal.is_correct ? 'is-right' : 'is-wrong');
        view.feedback.replaceChildren(...parts);

        const isLast = questions.every((item) => item.result);
        const nextButton = createQuizButton(isLast ? 'See your score' : 'Next question');
        nextButton.addEventListener('click', () => goToNext(nextButton, view.leaveButton));

        // Next takes Check's place, beside Leave quiz.
        view.checkButton.replaceWith(nextButton);
        nextButton.focus();
    }

    function goToNext(button, leaveButton) {
        setNotice('');

        if (mode === 'saved' && countsAreStale) {
            resync('');
            return;
        }

        const index = questions.findIndex((question) => !question.result);

        if (index === -1) {
            seeScore(button, leaveButton);
            return;
        }

        showQuestion(index);
    }

    // ----- The score -----

    function startFinishing() {
        finishRequest = postProgress(`/quiz-attempts/${attemptId}/finish`).catch((err) => {
            console.error(err);
            return null;
        });
    }

    // Shows the score from the finish sent after the last answer, waiting for it if it's still on its way.
    // If that one couldn't be sent or the server failed, a new finish is sent now (finishing twice is harmless).
    // leaveButton is the question screen's Leave quiz, when there is one. It's disabled while the score is worked out,
    // as during Check, so leaving can't be overtaken by the score screen arriving a moment later.
    async function seeScore(button, leaveButton = null) {
        if (mode === 'try') {
            showFinish(buildTryResult());
            return;
        }

        setNotice('');

        if (leaveButton) {
            leaveButton.disabled = true;
        }

        const result = await sendFromButton(button, 'Working out your score...', async () => {
            const automatic = finishRequest;
            finishRequest = null;
            const earlier = automatic ? await automatic : null;

            if (earlier !== null && earlier.status < 500) {
                return earlier;
            }

            return postProgress(`/quiz-attempts/${attemptId}/finish`);
        });

        // Back on after a failure, so the student can still leave and try later.
        if (leaveButton) {
            leaveButton.disabled = false;
        }

        if (result === null) {
            return;
        }

        if (result.ok) {
            showFinish(result.data);
            return;
        }

        handleQuizRefusal(result);
    }

    // Every question has an answer but there's no score yet (after a refresh, or a question removed at the end).
    function showAllAnswered() {
        const scoreButton = createQuizButton('See your score');
        scoreButton.addEventListener('click', () => seeScore(scoreButton));

        showScreen(createMessage('You\'ve answered every question.'), createQuizActions(scoreButton));
        seeScore(scoreButton);
    }

    // Try mode keeps its own score, in the same shape as the server's finish, so one screen shows both.
    function buildTryResult() {
        const score = questions.filter((question) => question.result?.is_correct).length;

        return {
            score,
            question_count: questions.length,
            percent: Math.round((score / questions.length) * 100),
            best: null,
            is_new_best: false,
            review: questions
                .filter((question) => question.result && !question.result.is_correct)
                .map((question) => ({ question_id: question.id, prompt: question.prompt, ...question.result }))
        };
    }

    // The right option's text comes from the page's own copy of the question. It's null if the question was edited
    // since (its options have new ids), and then the line is left out.
    function findOptionText(questionId, optionId) {
        const question = questions.find((item) => item.id === questionId);
        return question?.options.find((option) => option.id === optionId)?.text ?? null;
    }

    function createReviewItem(item) {
        const entry = document.createElement('li');
        entry.className = 'lesson-quiz-review-item';
        entry.append(createQuizText(item.prompt, 'lesson-quiz-prompt'));

        if (item.correct_option_id !== null) {
            const optionText = findOptionText(item.question_id, item.correct_option_id);

            if (optionText !== null) {
                const line = document.createElement('p');
                line.className = 'lesson-quiz-right-answer';
                line.append('Right answer: ', formatInlineNotes(optionText));
                entry.append(line);
            }
        }
        else if (item.accepted_answers.length > 0) {
            entry.append(createAcceptedAnswers(item.accepted_answers));
        }

        if (item.explanation) {
            entry.append(createExplanation(item.explanation));
        }

        return entry;
    }

    function showFinish(result) {
        finishRequest = null;

        const heading = document.createElement('h3');
        heading.className = 'lesson-quiz-heading';
        heading.tabIndex = -1;
        heading.textContent = 'Your score';

        const score = document.createElement('p');
        score.className = 'lesson-quiz-score';
        score.textContent = `${result.score} out of ${result.question_count} (${result.percent}%)`;

        const parts = [heading, score];

        if (mode === 'try') {
            parts.push(createMessage('This score isn\'t saved.'));
        }
        else if (result.is_new_best) {
            parts.push(createMessage('Your best score yet!'));
        }
        else if (result.best) {
            parts.push(createMessage(`Best score: ${describeScore(result.best)}.`));
        }

        if (result.review.length === 0) {
            parts.push(createMessage('You got every question right.'));
        }
        else {
            const reviewHeading = document.createElement('h4');
            reviewHeading.textContent = 'Questions to look at again';

            const list = document.createElement('ol');
            list.className = 'lesson-quiz-review';
            list.setAttribute('role', 'list');
            result.review.forEach((item) => list.append(createReviewItem(item)));

            parts.push(reviewHeading, list);
        }

        const againButton = createQuizButton('Try again');
        againButton.addEventListener('click', () => startQuiz(false, againButton));
        parts.push(createQuizActions(againButton));

        if (mode === 'try') {
            parts.push(createQuizActions(createQuizLoginLink('Log in to keep your scores')));
        }

        showScreen(...parts);
        heading.focus();
    }

    loadSummary();
    return element;
}

// The quiz section. It is built once per visit and kept (see quizView), so its place survives a look at the notes.
// The lesson's content isn't needed: the quiz has its own routes.
function renderQuiz() {
    if (quizView === null) {
        quizView = createQuiz();
    }

    return quizView;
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
    },
    {
        key: 'quiz',
        labelFor: () => 'Quiz',
        exists: (details) => details.has_quiz,
        // The quiz is a separate mastery score, not part of finishing the lesson, so it never gets a tick.
        isDone: () => false,
        render: renderQuiz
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