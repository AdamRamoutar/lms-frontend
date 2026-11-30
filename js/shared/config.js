// Live Server runs on 127.0.0.1, so pages opened there talk to the API on this computer.
const API_URL = window.location.hostname === '127.0.0.1' ? 'http://localhost:3000' : 'https://lms-api-wco0.onrender.com';

const SITE_NAME = 'Carivo';
// Cxora