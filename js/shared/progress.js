// Verified progress on the study page: it tells the server what the student watched and read, and the server decides
// what counts. Needs config.js (API_URL), auth.js (buildRequestHeaders) and, for videos, js/vendor/playerjs.min.js.

const WATCH_REPORT_INTERVAL_MS = 15000;
// A move forward counts as normal playback if it's no more than real time allows at the fastest speed (2x), plus a
// little room. A late timeupdate (a busy or hidden tab) still fits. A seek jumps much further, so it starts a new piece.
const WATCH_MAX_RATE = 2;
const WATCH_STEP_SLACK_SECONDS = 1;
// The server takes at most 20 pieces in one report. The rest wait for the next one.
const WATCH_MAX_RANGES_PER_REPORT = 20;
// If the server can't be reached for a long time, only the latest pieces are kept, so the list can't grow forever.
const WATCH_MAX_UNSENT_RANGES = 200;

// Sends a progress request. Answers { ok, status, data }: a refusal is an answer, and only a network failure throws.
// keepalive lets the request finish even while the page is closing, which is often when the last seconds are sent.
async function postProgress(path, body = null, { keepalive = false } = {}) {
    const headers = buildRequestHeaders();

    if (body !== null) {
        headers['Content-Type'] = 'application/json';
    }

    const response = await fetch(`${API_URL}${path}`, {
        method: 'POST',
        headers,
        body: body === null ? undefined : JSON.stringify(body),
        keepalive
    });

    const data = await response.json().catch(() => ({}));

    return { ok: response.ok, status: response.status, data };
}

// Player.js is our own copy in js/vendor. If it failed to load, videos still play, they just aren't tracked.
function canTrackVideos() {
    return typeof playerjs !== 'undefined';
}

// Follows one Bunny player and reports the pieces of the video the student plays, like { from: 30, to: 45.2 }.
// A report goes every 15 seconds while playing, and also on pause, at the end, when the tab is hidden or closed,
// and when the tracker is stopped (another video or section was picked).
// onUpdate(data) gets each answer the server accepted. onStop(reason) is called once if tracking has to end:
// 'login' when the login is no longer good, 'unavailable' when the server won't track this video.
function createWatchTracker(iframe, videoId, { onUpdate, onStop }) {
    const player = new playerjs.Player(iframe);
    const unsent = [];
    let pieceStart = null;   // where the piece being played now began
    let lastSeconds = null;  // the latest position seen in that piece
    let lastSeenAt = null;   // when that position was seen, from performance.now(), in milliseconds
    let timer = null;
    let isSending = false;
    let isStopped = false;

    // Queues the piece played so far. keepGoing carries on from the same point, so a piece split across two reports
    // stays joined; otherwise the piece ends here (a jump, a pause, the end).
    function queueCurrentPiece(keepGoing) {
        if (pieceStart !== null && lastSeconds > pieceStart) {
            unsent.push({ from: pieceStart, to: lastSeconds });
        }

        if (keepGoing && lastSeconds !== null) {
            pieceStart = lastSeconds;
        }
        else {
            pieceStart = null;
            lastSeconds = null;
        }

        if (unsent.length > WATCH_MAX_UNSENT_RANGES) {
            unsent.splice(0, unsent.length - WATCH_MAX_UNSENT_RANGES);
        }
    }

    function handleTime(data) {
        const seconds = Number(data?.seconds);

        if (isStopped || !Number.isFinite(seconds)) {
            return;
        }

        const now = performance.now();

        // How far the video could have moved since the last position, at up to 2x speed.
        const isPlayingOn = lastSeconds !== null
            && seconds >= lastSeconds
            && seconds - lastSeconds <= ((now - lastSeenAt) / 1000) * WATCH_MAX_RATE + WATCH_STEP_SLACK_SECONDS;

        // A jump (forwards or back) ends the piece, and a new one starts where the student landed.
        if (!isPlayingOn) {
            queueCurrentPiece(false);
            pieceStart = seconds;
        }

        lastSeconds = seconds;
        lastSeenAt = now;
    }

    function startTimer() {
        if (timer === null) {
            timer = setInterval(() => send(), WATCH_REPORT_INTERVAL_MS);
        }
    }

    function stopTimer() {
        clearInterval(timer);
        timer = null;
    }

    function handlePlay() {
        if (!isStopped) {
            startTimer();
        }
    }

    // Pause and the end both close the piece and send it straight away.
    function handlePauseOrEnd() {
        if (isStopped) {
            return;
        }

        queueCurrentPiece(false);
        stopTimer();
        send();
    }

    function handleVisibility() {
        if (document.visibilityState === 'hidden') {
            send({ keepalive: true });
        }
    }

    function handlePageHide() {
        send({ keepalive: true });
    }

    async function send({ keepalive = false } = {}) {
        queueCurrentPiece(true);

        // A closing page can't wait for a report already on its way, so it sends its own.
        if ((isSending && !keepalive) || unsent.length === 0) {
            return;
        }

        const ranges = unsent.splice(0, WATCH_MAX_RANGES_PER_REPORT);

        // Only normal reports use the flag. A closing page's report runs alongside, and must not clear the flag
        // while a normal report is still on its way.
        if (!keepalive) {
            isSending = true;
        }

        try {
            const result = await postProgress(`/videos/${videoId}/watch`, { ranges }, { keepalive });

            if (result.ok) {
                onUpdate(result.data);
                return;
            }

            // The server compares against real time, so the same pieces will fit once a little more time has passed.
            if (result.status === 409 && result.data.code === 'REPORT_TOO_FAST') {
                unsent.unshift(...ranges);
                return;
            }

            if (result.status === 401) {
                finish('login');
                return;
            }

            // Anything else (the lesson was unpublished, the video has no length yet) won't fix itself by retrying.
            finish('unavailable');
        }
        catch (err) {
            // Offline for a moment: the pieces go back in the queue and ride along with the next report.
            console.error(err);
            unsent.unshift(...ranges);
        }
        finally {
            if (!keepalive) {
                isSending = false;
            }
        }
    }

    function stop({ sendLast = true } = {}) {
        if (isStopped) {
            return;
        }

        if (sendLast) {
            queueCurrentPiece(false);
            send();
        }

        isStopped = true;
        stopTimer();
        document.removeEventListener('visibilitychange', handleVisibility);
        window.removeEventListener('pagehide', handlePageHide);
    }

    function finish(reason) {
        stop({ sendLast: false });
        onStop(reason);
    }

    // Player.js queues the listeners until the player says it's ready. Every handler checks isStopped, because
    // the old player's messages can still arrive for a moment after it is replaced.
    player.on('ready', () => {
        player.on('timeupdate', handleTime);
        player.on('play', handlePlay);
        player.on('pause', handlePauseOrEnd);
        player.on('ended', handlePauseOrEnd);
    });

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pagehide', handlePageHide);

    return { stop };
}