// A failed request becomes an error that carries its status, so a page can tell "not found" from "something broke".
async function fetchJson(url, options = {}) {
    const response = await fetch(url, options);

    if (!response.ok) {
        const error = new Error(`Request failed (${response.status})`);
        error.status = response.status;
        throw error;
    }

    return response.json();
}

// The same, with the login token attached, for the admin routes.
function fetchAdminJson(url) {
    return fetchJson(url, { headers: buildRequestHeaders() });
}

// Sends a change to an admin route (POST, PUT, PATCH or DELETE), with an optional JSON body.
// The method is passed to fetch as it is, so any of these work. PUT replaces a whole thing (a quiz question),
// PATCH changes only the fields sent.
// Unlike fetchJson, a refusal is returned rather than thrown. A 401 or a 409 is an answer the page has to explain,
// such as which field is at fault or which message to show, so the caller needs the status and the body.
// Only a network failure throws, because then there is no answer at all.
async function sendAdminJson(url, method, body) {
    const hasBody = body !== undefined;

    // Content-Type tells the server "the body is JSON". With no body there is nothing to describe, so it is left out.
    const headers = hasBody
        ? { ...buildRequestHeaders(), 'Content-Type': 'application/json' }
        : buildRequestHeaders();

    const response = await fetch(url, {
        method,
        headers,
        body: hasBody ? JSON.stringify(body) : undefined
    });

    // An answer with no body, or a broken one, must not hide the status, so a failed read becomes an empty object.
    const data = await response.json().catch(() => ({}));

    return { ok: response.ok, status: response.status, data };
}