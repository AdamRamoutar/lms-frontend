const panel = document.querySelector('.course-panel');
const panelContent = document.querySelector('.course-panel-content');
const mainArea = document.querySelector('.course-main');
const backLink = document.querySelector('.back-link');

const subjectParam = new URLSearchParams(window.location.search).get('subject');

// The outline is loaded once and kept, so choosing a topic only changes the main area and the panel stays as it is.
let currentOutline = null;
// Counts selections, so a slow response for an earlier topic can't overwrite a later one.
let latestSelection = 0;
// The student's progress in this subject. hasProgress is false when logged out or when the request failed,
// so "nothing completed" and "unknown" are never confused.
let hasProgress = false;
let completedLessonIds = new Set();
let completedByTopic = new Map();

// Where the Continue button points, as GET /subjects/:id/continue answered. Null when logged out or the request failed.
let continueAnswer = null;

// A missing or malformed topic means "no topic chosen".
function readActiveTopicId() {
    const value = new URLSearchParams(window.location.search).get('topic');
    const parsed = Number(value);

    return value !== null && Number.isInteger(parsed) ? parsed : null;
}

function getAllTopics(outline) {
    return outline.modules.flatMap((moduleRow) => moduleRow.topics);
}

// A whole-number percentage, or null when there is nothing to measure, so the page shows nothing instead of "NaN%".
function getPercent(done, total) {
    if (total === 0) {
        return null;
    }

    return Math.round((done / total) * 100);
}

// The overall bar for the subject: a percentage, a bar, and "12 of 30 lessons".
function createOverallProgress(outline) {
    const total = getAllTopics(outline).reduce((sum, topic) => sum + topic.lesson_count, 0);
    const done = completedLessonIds.size;
    const percent = getPercent(done, total);

    if (percent === null) {
        return null;
    }

    const block = document.createElement('div');
    block.className = 'course-progress';

    const label = document.createElement('p');
    label.className = 'course-progress-label';
    label.textContent = `${percent}% complete`;

    const bar = document.createElement('progress');
    bar.max = 100;
    bar.value = percent;
    bar.setAttribute('aria-label', 'Overall progress');

    const counts = document.createElement('p');
    counts.className = 'course-progress-count';
    counts.textContent = `${done} of ${total} ${total === 1 ? 'lesson' : 'lessons'}`;

    block.append(label, bar, counts);
    return block;
}

// A section's share of finished lessons, worked out from its topics. Null until the student has finished one,
// so a fresh course isn't a column of "0%".
function getModulePercent(moduleRow) {
    const total = moduleRow.topics.reduce((sum, topic) => sum + topic.lesson_count, 0);
    const done = moduleRow.topics.reduce((sum, topic) => sum + (completedByTopic.get(topic.id) ?? 0), 0);

    return done > 0 ? getPercent(done, total) : null;
}

const CONTINUE_WORDS = {
    start: 'Start the first lesson',
    continue: 'Continue where you left off',
    next: 'Next lesson'
};

// The Continue button: a link to the lesson the server picked, with its topic under it. A finished subject gets a
// short line instead. Anything else (logged out, nothing published, the request failed) gets nothing.
function createContinueBlock() {
    if (!continueAnswer) {
        return null;
    }

    const block = document.createElement('div');
    block.className = 'continue-block';

    if (continueAnswer.kind === 'done') {
        const finished = document.createElement('p');
        finished.className = 'continue-label';
        finished.textContent = 'You have completed every lesson in this subject.';
        block.append(finished);
        return block;
    }

    const words = CONTINUE_WORDS[continueAnswer.kind];

    if (!words || !continueAnswer.lesson) {
        return null;
    }

    const label = document.createElement('p');
    label.className = 'continue-label';
    label.textContent = words;

    const link = document.createElement('a');
    link.className = 'button continue-link';
    link.href = `content.html?subtopic=${continueAnswer.lesson.id}`;
    link.textContent = continueAnswer.lesson.title;
    // Read as one sentence, like "Continue where you left off: Fractions".
    link.setAttribute('aria-label', `${words}: ${continueAnswer.lesson.title}`);

    const topic = document.createElement('p');
    topic.className = 'continue-topic';
    topic.textContent = continueAnswer.lesson.topic_title;

    block.append(label, link, topic);
    return block;
}

// Where the Continue button should go. Like progress, it's secondary, so a failure here never stops the course page.
async function loadContinue(subjectId) {
    if (!isLoggedIn()) {
        return null;
    }

    try {
        const response = await fetch(`${API_URL}/subjects/${subjectId}/continue`, { headers: buildRequestHeaders() });

        if (response.status === 401) {
            clearToken();
            return null;
        }

        return response.ok ? await response.json() : null;
    }
    catch (err) {
        console.error(err);
        return null;
    }
}

function createModule(outline, moduleRow, index, moduleLabel) {
    const details = document.createElement('details');
    details.className = 'course-module';

    const summary = document.createElement('summary');
    summary.textContent = `${moduleLabel} ${index + 1}: ${moduleRow.title}`;

    // Like topics, a section only shows a percentage once the student has finished a lesson in it.
    if (hasProgress) {
        const percent = getModulePercent(moduleRow);

        if (percent !== null) {
            const badge = document.createElement('span');
            badge.className = 'module-progress';
            badge.textContent = `${percent}%`;
            summary.append(badge);
        }
    }

    const list = document.createElement('ol');
    list.className = 'course-topics';

    moduleRow.topics.forEach((topic) => {
        const item = document.createElement('li');
        const link = document.createElement('a');
        link.href = `course.html?subject=${outline.id}&topic=${topic.id}`;
        link.dataset.topicId = topic.id;
        link.textContent = topic.title;

        // Only a topic the student has started gets a percentage, so a fresh course isn't a column of "0%".
        if (hasProgress) {
            const done = completedByTopic.get(topic.id) ?? 0;
            const percent = getPercent(done, topic.lesson_count);

            if (done > 0 && percent !== null) {
                const badge = document.createElement('span');
                badge.className = 'topic-progress';
                badge.textContent = `${percent}%`;
                link.append(badge);

                // The link's spoken name keeps the visible title first, so voice control still works.
                link.setAttribute('aria-label', `${topic.title}, ${percent}% complete`);
            }
        }

        item.append(link);
        list.append(item);
    });

    details.append(summary, list);
    return details;
}

// Built once. Which entry is highlighted, and which modules are open, is handled by selectTopic.
function showPanel(outline) {
    const { moduleLabel } = getLevelDetails(outline.level_name);
    const topicCount = getAllTopics(outline).length;

    const title = document.createElement('h2');
    title.className = 'course-panel-title';
    title.textContent = outline.name;

    const count = document.createElement('p');
    count.className = 'course-panel-count';
    count.textContent = `${topicCount} ${topicCount === 1 ? 'topic' : 'topics'}`;

    const aboutLink = document.createElement('a');
    aboutLink.className = 'course-panel-link';
    aboutLink.href = `course.html?subject=${outline.id}`;
    aboutLink.dataset.about = 'true';
    aboutLink.textContent = 'About this subject';

    const modules = outline.modules.map((moduleRow, index) =>
        createModule(outline, moduleRow, index, moduleLabel)
    );

    // The overall bar only exists for a student whose progress loaded, so everyone else sees the panel as before.
    const overall = hasProgress ? createOverallProgress(outline) : null;

    const parts = [title, count];

    if (overall) {
        parts.push(overall);
    }

    const continueBlock = createContinueBlock();

    if (continueBlock) {
        parts.push(continueBlock);
    }

    parts.push(aboutLink, ...modules);
    panelContent.replaceChildren(...parts);

    if (modules.length === 0) {
        const empty = document.createElement('p');
        empty.textContent = 'No content has been added yet.';
        panelContent.append(empty);
    }
}

function showOverview(outline) {
    const heading = document.createElement('h1');
    heading.textContent = outline.name;
    mainArea.replaceChildren(heading);

    // On a phone the panel is in a drawer, so the overview has its own Continue button.
    const continueBlock = createContinueBlock();

    if (continueBlock) {
        mainArea.append(continueBlock);
    }

    if (outline.description) {
        const description = document.createElement('p');
        description.textContent = outline.description;
        mainArea.append(description);
    }

    const topics = getAllTopics(outline);
    const lessonCount = topics.reduce((total, topic) => total + topic.lesson_count, 0);

    const moduleWord = getLevelDetails(outline.level_name).moduleLabel.toLowerCase();

    const stats = document.createElement('ul');
    stats.className = 'course-stats';

    [
        `${outline.modules.length} ${moduleWord}${outline.modules.length === 1 ? '' : 's'}`,
        `${topics.length} ${topics.length === 1 ? 'topic' : 'topics'}`,
        `${lessonCount} ${lessonCount === 1 ? 'lesson' : 'lessons'}`
    ].forEach((text) => {
        const item = document.createElement('li');
        item.textContent = text;
        stats.append(item);
    });

    mainArea.append(stats);
}

function createLessonRow(lesson) {
    const item = document.createElement('li');
    item.className = 'lesson-row';

    const link = document.createElement('a');
    link.className = 'lesson-link';
    link.href = `content.html?subtopic=${lesson.id}`;

    const title = document.createElement('span');
    title.className = 'lesson-title-text';
    title.textContent = lesson.title;

    // A finished lesson shows "Completed" in place of Free or Locked, because that's the most useful fact about it.
    const isComplete = hasProgress && completedLessonIds.has(lesson.id);
    const badge = document.createElement('span');

    if (isComplete) {
        badge.className = 'badge badge-complete';
        badge.textContent = 'Completed';
    }
    else {
        badge.className = lesson.is_free ? 'badge badge-free' : 'badge badge-locked';
        badge.textContent = lesson.is_free ? 'Free' : 'Locked';
    }

    link.append(title, badge);
    item.append(link);
    return item;

}

async function showTopic(topic, selection) {
    const heading = document.createElement('h1');
    heading.textContent = topic.title;

    const status = document.createElement('p');
    status.textContent = 'Loading lessons...';

    mainArea.replaceChildren(heading, status);

    try {
        const lessons = await fetchJson(`${API_URL}/topics/${topic.id}/subtopics`);

        // The student has already chosen something else, so this answer is out of date.
        if (selection !== latestSelection) {
            return;
        }

        if (lessons.length === 0) {
            status.textContent = 'No lessons have been added to this topic yet.';
            return;
        }

        const list = document.createElement('ol');
        list.className = 'lesson-list';
        // Removing the list markers in CSS makes Safari drop the list meaning, so it's restored here.
        list.setAttribute('role', 'list');
        list.append(...lessons.map(createLessonRow));

        const parts = [heading];

        // The summary only appears when there is progress to report, so it never says "0 of 3" to a visitor.
        if (hasProgress) {
            const done = lessons.filter((lesson) => completedLessonIds.has(lesson.id)).length;
            const summary = document.createElement('p');
            summary.className = 'topic-progress-summary';
            summary.textContent = `${done} of ${lessons.length} ${lessons.length === 1 ? 'lesson' : 'lessons'} completed`;
            parts.push(summary);
        }

        parts.push(list);
        mainArea.replaceChildren(...parts);
    }
    catch (err) {
        console.error(err);

        if (selection === latestSelection) {
            status.textContent = 'Sorry, we could not load the lessons. Please try again.';
        }
    }
}

function showMessage(title, text) {
    const heading = document.createElement('h1');
    heading.textContent = title;

    const paragraph = document.createElement('p');
    paragraph.textContent = text;

    panelContent.replaceChildren();
    mainArea.replaceChildren(heading, paragraph);
}

// Highlights the chosen entry, opens its module, and fills the main area. Modules the student opened earlier stay open.
function selectTopic(requestedTopicId) {
    latestSelection += 1;
    const selection = latestSelection;

    const activeTopic = getAllTopics(currentOutline).find((topic) => topic.id === requestedTopicId) ?? null;

    panel.querySelectorAll('[aria-current]').forEach((element) => element.removeAttribute('aria-current'));

    const link = activeTopic === null
        ? panel.querySelector('[data-about]')
        : panel.querySelector(`[data-topic-id="${activeTopic.id}"]`);

    link.setAttribute('aria-current', 'page');

    const moduleElement = link.closest('details');

    if (moduleElement) {
        moduleElement.open = true;
    }

    if (activeTopic === null) {
        showOverview(currentOutline);
        return;
    }

    showTopic(activeTopic, selection);
}

// The student's completed lessons in this subject, or null if there is no progress to show.
// Progress is secondary, so a failure here never stops the course page.
async function loadProgress(subjectId) {
    if (!isLoggedIn()) {
        return null;
    }

    try {
        const response = await fetch(`${API_URL}/subjects/${subjectId}/progress`, { headers: buildRequestHeaders() });

        if (response.status === 401) {
            clearToken();
            return null;
        }

        return response.ok ? await response.json() : null;
    }
    catch (err) {
        console.error(err);
        return null;
    }
}

// Turns the list into two lookups: which lessons are complete, and how many per topic.
function setProgress(entries) {
    hasProgress = true;
    completedLessonIds = new Set(entries.map((entry) => entry.subtopic_id));
    completedByTopic = new Map();

    entries.forEach((entry) => {
        completedByTopic.set(entry.topic_id, (completedByTopic.get(entry.topic_id) ?? 0) + 1);
    });
}

async function loadCourse() {
    const subjectId = Number(subjectParam);

    if (!Number.isInteger(subjectId) || subjectId < 1) {
        showMessage('Subject not found', 'No subject was selected. Please go back and choose a subject.');
        return;
    }

    try {
        // The outline and the student's progress don't depend on each other, so they load together.
        const [outline, progress, continueResult] = await Promise.all([
            fetchJson(`${API_URL}/subjects/${subjectId}/outline`),
            loadProgress(subjectId),
            loadContinue(subjectId)
        ]);

        currentOutline = outline;

        continueAnswer = continueResult;

        if (progress) {
            setProgress(progress);
        }

        // Back goes to the subject list for this level, and for a CAPE unit, to that unit's list.
        backLink.href = `subjects.html?level=${currentOutline.level_id}${currentOutline.unit ? `&unit=${currentOutline.unit}` : ''}`;
        document.title = `${currentOutline.name} | ${SITE_NAME}`;

        showPanel(currentOutline);
        selectTopic(readActiveTopicId());
    }
    catch (err) {
        console.error(err);

        if (err.status === 404) {
            showMessage('Subject not found', 'This subject could not be found. Please go back and choose another.');
            return;
        }

        showMessage('Something went wrong', 'Sorry, we could not load this subject. Please refresh the page or try again later.');
    }
}

// One listener for the whole panel, instead of one per link.
panel.addEventListener('click', (event) => {
    // Only topic and overview links switch the page in place. Any other link (like Continue) opens normally.
    const link = event.target.closest('a[data-topic-id], a[data-about]');

    // Clicks meant for a new tab or window keep their normal behaviour.
    if (!link || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
        return;
    }

    event.preventDefault();

    if (link.href !== window.location.href) {
        window.history.pushState(null, '', link.href);
    }

    selectTopic(readActiveTopicId());
});

// The browser's Back and Forward buttons change the address without a page load, so the page follows them.
window.addEventListener('popstate', () => {
    if (currentOutline) {
        selectTopic(readActiveTopicId());
    }
});

loadCourse();

// A page restored from the browser's back/forward cache keeps its old numbers and doesn't run its scripts again,
// so after finishing a lesson and pressing Back it would show stale progress. Reloading brings it up to date.
window.addEventListener('pageshow', (event) => {
    if (event.persisted) {
        window.location.reload();
    }
});

