import { getAdminSession, signInAdmin } from '../auth.js';

const form = document.querySelector('#admin-login-form');
const feedback = document.querySelector('#admin-login-feedback');
const submitButton = document.querySelector('#admin-login-submit');

function setFeedback(message, isError = false) {
  feedback.textContent = message;
  feedback.classList.toggle('is-error', isError);
}

try {
  const session = await getAdminSession();
  if (session) window.location.replace('./dashboard.html');
} catch (error) {
  setFeedback(error.message || 'Supabase is not configured yet.', true);
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const email = String(new FormData(form).get('email') ?? '').trim();
  const password = String(new FormData(form).get('password') ?? '');
  if (!form.reportValidity()) return;

  submitButton.disabled = true;
  setFeedback('Checking your administrator access…');
  try {
    await signInAdmin(email, password);
    setFeedback('Signed in. Opening the store dashboard…');
    window.location.replace('./dashboard.html');
  } catch (error) {
    setFeedback(error.message || 'Sign in could not be completed. Check your details and try again.', true);
  } finally {
    submitButton.disabled = false;
  }
});
