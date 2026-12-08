// ---------- The needs attention list ----------
// Built from GET /admin/attention. The admin home shows it for every subject, and the content page's subject summary for one.

// The route's lists, by name. Used to count items and to split them by subject.
const ATTENTION_LISTS = [
    'empty_subjects', 'ready_drafts', 'empty_lessons',
    'hidden_sections', 'hidden_topics', 'empty_sections', 'empty_topics'
];

// Every row in every list is one item, so the total is the lengths added up.
function countAttentionItems(data) {
    return ATTENTION_LISTS.reduce((sum, listName) => sum + data[listName].length, 0);
}

// Where an item sits, such as "CSEC MATH › Section 2: Algebra › Circles".
// upTo says how far down to name: "subject" for a section, "section" for a topic, "topic" for a lesson.
// The subject is left out when the whole list is for one subject.
function describeAttentionPlace(row, { showSubject, upTo }) {
    const { moduleLabel } = getLevelDetails(row.level_name);
    const parts = [];

    if (showSubject) {
        parts.push(`${row.level_name} ${row.subject_name}`);
    }

    if (upTo === 'section' || upTo === 'topic') {
        parts.push(`${moduleLabel}: ${row.module_title}`);
    }

    if (upTo === 'topic') {
        parts.push(row.topic_title);
    }

    return parts.join(' › ');
}

// One item: its name, where it sits, and what needs doing. Always a real link, so it can be opened in a new tab.
// onActivate, given only on the content page, replaces a plain click with something that stays on the page.
function createAttentionItem({ title, place, detail, href, onActivate }) {
    const link = document.createElement('a');
    link.className = 'admin-attention-item';
    link.href = href;

    const name = document.createElement('span');
    name.className = 'admin-attention-title';
    name.textContent = title;
    link.append(name);

    if (place) {
        const where = document.createElement('span');
        where.className = 'admin-attention-place';
        where.textContent = place;
        link.append(where);
    }

    const what = document.createElement('span');
    what.className = 'admin-attention-detail';
    what.textContent = detail;
    link.append(what);

    if (onActivate) {
        link.addEventListener('click', (event) => {
            // Clicks meant for a new tab or window keep their normal behaviour.
            if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
                return;
            }

            event.preventDefault();
            onActivate();
        });
    }

    return link;
}

// Sorts the route's six lists into four groups, each a list of ready-made items.
function buildAttentionGroups(data, { showSubject, actions }) {
    const lessonItem = (row, detail) => createAttentionItem({
        title: row.lesson_title,
        place: describeAttentionPlace(row, { showSubject, upTo: 'topic' }),
        detail,
        href: `admin-content.html?subject=${row.subject_id}&lesson=${row.lesson_id}`,
        onActivate: actions ? () => actions.openLesson(row.lesson_id) : null
    });

    // A section or topic has no address of its own, so the link opens its subject. On the content page it is shown in the tree instead.
    const sectionItem = (row, detail) => createAttentionItem({
        title: `${getLevelDetails(row.level_name).moduleLabel}: ${row.module_title}`,
        place: describeAttentionPlace(row, { showSubject, upTo: 'subject' }),
        detail,
        href: `admin-content.html?subject=${row.subject_id}`,
        onActivate: actions ? () => actions.reveal(`module-${row.module_id}`) : null
    });

    const topicItem = (row, detail) => createAttentionItem({
        title: row.topic_title,
        place: describeAttentionPlace(row, { showSubject, upTo: 'section' }),
        detail,
        href: `admin-content.html?subject=${row.subject_id}`,
        onActivate: actions ? () => actions.reveal(`topic-${row.topic_id}`) : null
    });

    // A subject with nothing in it. On the content page, the click turns editing on and goes to "+ Add section".
    const subjectItem = (row) => createAttentionItem({
        title: `${row.level_name} ${row.subject_name}`,
        place: '',
        detail: `No ${getLevelDetails(row.level_name).moduleLabel.toLowerCase()}s yet`,
        href: `admin-content.html?subject=${row.subject_id}`,
        onActivate: actions ? actions.startEditing : null
    });

    return [
        {
            title: 'Ready to publish',
            open: true,
            items: data.ready_drafts.map((row) => lessonItem(row, `Draft with ${describeLessonContent(row)}`))
        },
        {
            title: 'Empty lessons',
            items: data.empty_lessons.map((row) => lessonItem(row, 'No notes or videos yet'))
        },
        {
            title: 'Hidden from students',
            items: [
                ...data.hidden_sections.map((row) => sectionItem(row, 'No live lessons inside')),
                ...data.hidden_topics.map((row) => topicItem(row, `${countText(row.lesson_count, 'draft lesson')}, none live`))
            ]
        },
        {
            title: 'Nothing added yet',
            items: [
                ...data.empty_subjects.map(subjectItem),
                ...data.empty_sections.map((row) => sectionItem(row, 'No topics yet')),
                ...data.empty_topics.map((row) => topicItem(row, 'No lessons yet'))
            ]
        }
    ];
}

// One group as a <details>, so a long group can be folded away. Its count is in the title.
function createAttentionGroup(group) {
    const details = document.createElement('details');
    details.className = 'admin-attention-group';
    details.open = Boolean(group.open);

    const summary = document.createElement('summary');
    summary.textContent = `${group.title} (${group.items.length})`;

    // Removing the list markers in CSS makes Safari drop the list meaning, so it's restored here.
    const list = document.createElement('ul');
    list.className = 'admin-attention-list';
    list.setAttribute('role', 'list');

    list.append(...group.items.map((itemElement) => {
        const entry = document.createElement('li');
        entry.append(itemElement);
        return entry;
    }));

    details.append(summary, list);
    return details;
}

// Splits the route's answer into one set of lists per subject, in level order, then subject order.
// Every row says which subject it belongs to, so each row just goes into its subject's matching list.
function splitAttentionBySubject(data) {
    const subjects = new Map();

    ATTENTION_LISTS.forEach((listName) => {
        data[listName].forEach((row) => {
            if (!subjects.has(row.subject_id)) {
                subjects.set(row.subject_id, {
                    id: row.subject_id,
                    levelId: row.level_id,
                    name: `${row.level_name} ${row.subject_name}`,
                    data: Object.fromEntries(ATTENTION_LISTS.map((name) => [name, []]))
                });
            }

            subjects.get(row.subject_id).data[listName].push(row);
        });
    });

    return [...subjects.values()].sort((a, b) => a.levelId - b.levelId || a.id - b.id);
}

// One subject on the admin home: a box with its name and count on top, a link to open it, and its groups inside.
// The subject is named once, on the box, so the lines inside leave it out.
function createAttentionSubject(subject, startOpen) {
    const details = document.createElement('details');
    details.className = 'admin-attention-subject';
    details.open = startOpen;

    const summary = document.createElement('summary');
    summary.textContent = `${subject.name} (${countAttentionItems(subject.data)})`;

    const openLink = document.createElement('a');
    openLink.className = 'admin-attention-open';
    openLink.href = `admin-content.html?subject=${subject.id}`;
    openLink.textContent = 'Open this subject';

    const groups = buildAttentionGroups(subject.data, { showSubject: false, actions: null })
        .filter((group) => group.items.length > 0)
        .map(createAttentionGroup);

    details.append(summary, openLink, ...groups);
    return details;
}

// Fills container with the list for one subject (subjectId) or for every subject (null).
// actions is given only on the content page: { openLesson(id), reveal(key) }.
// If the container has left the page by the time the answer arrives (the admin moved on), the answer is dropped.
async function showAttentionList(container, { subjectId = null, actions = null } = {}) {
    const heading = document.createElement('h2');
    heading.textContent = 'Needs attention';

    const status = document.createElement('p');
    status.className = 'admin-attention-status';
    status.textContent = 'Checking what needs attention...';

    container.replaceChildren(heading, status);

    let data;

    try {
        const query = subjectId === null ? '' : `?subject=${subjectId}`;
        data = await fetchAdminJson(`${API_URL}/admin/attention${query}`);
    }
    catch (err) {
        console.error(err);

        if (container.isConnected) {
            status.textContent = err.status === 401
                ? 'Your session has expired. Log in again to see this list.'
                : 'Sorry, we could not check what needs attention. Please refresh the page to try again.';
        }

        return;
    }

    if (!container.isConnected) {
        return;
    }

    const total = countAttentionItems(data);

    if (total === 0) {
        status.textContent = 'Nothing needs attention. Every lesson is live, and students can see every section and topic.';
        return;
    }

    // For one subject, the groups go straight in. For every subject, each subject gets its own box,
    // so it's always clear where an item belongs. With only one subject to show, its box starts open.
    if (subjectId !== null) {
        status.textContent = `${countText(total, 'item')} to look at.`;

        const groups = buildAttentionGroups(data, { showSubject: false, actions })
            .filter((group) => group.items.length > 0);

        container.append(...groups.map(createAttentionGroup));
        return;
    }

    const subjects = splitAttentionBySubject(data);
    status.textContent = `${countText(total, 'item')} to look at, in ${countText(subjects.length, 'subject')}.`;
    container.append(...subjects.map((subject) => createAttentionSubject(subject, subjects.length === 1)));
}
