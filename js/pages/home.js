// The landing page is for visitors. A student who is already logged in goes straight to the levels.
// replace() is used so that pressing Back doesn't return here and get sent forward again.
if (isLoggedIn()) {
    window.location.replace('levels.html');
}