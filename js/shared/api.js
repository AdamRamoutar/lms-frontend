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