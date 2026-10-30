/** Runs only in the user-selected tab. It submits only when the person selects the explicit change-and-submit action. */
export function fillApprovedForm(credentials, mode) {
  try {
  if (location.protocol !== "https:" || location.origin !== credentials.origin) throw new Error("The page origin does not match the account approved in Talos.");
  const visible = element => !element.disabled && !element.readOnly && element.getClientRects().length > 0 && getComputedStyle(element).visibility !== "hidden";
  const passwords = [...document.querySelectorAll('input[type="password"]')].filter(visible);
  if (!passwords.length || passwords.length > 4) throw new Error("A supported password form was not found. Complete this page manually.");
  if ([...document.querySelectorAll('input[autocomplete="one-time-code"],input[name*="captcha" i],iframe[src*="recaptcha"],iframe[src*="hcaptcha"]')].some(visible)) throw new Error("Complete the verification challenge before filling this form.");
  const form = passwords[0].form;
  if (!form || passwords.some(input => input.form !== form)) throw new Error("Choose a page with one clear password form.");
  if (new URL(form.action || location.href, location.href).origin !== credentials.origin) throw new Error("The form submits to a different origin. Talos will not fill it.");
  if (form.target && !["_self", "_top"].includes(form.target)) throw new Error("The form targets another window. Complete it manually.");
  const current = passwords.filter(input => input.autocomplete === "current-password");
  const next = passwords.filter(input => input.autocomplete === "new-password");
  let assignments = [];
  if (mode === "login") {
    if (passwords.length !== 1 || next.length) throw new Error("This is not a single-password login form.");
    assignments = [[passwords[0], credentials.currentPassword]];
    const usernames = [...form.querySelectorAll('input[autocomplete="username"],input[type="email"]')].filter(visible);
    if (usernames.length === 1) assignments.unshift([usernames[0], credentials.username]);
  } else if (mode === "change" || mode === "change_submit") {
    if (next.length > 0 && current.length <= 1 && next.length + current.length === passwords.length) {
      assignments = [...current.map(input => [input, credentials.currentPassword]), ...next.map(input => [input, credentials.replacementPassword])];
    } else if (passwords.length === 3 && /(?:change|update|reset).{0,30}password|password.{0,30}(?:change|update|reset)/i.test(form.textContent || "")) {
      assignments = [[passwords[0], credentials.currentPassword], [passwords[1], credentials.replacementPassword], [passwords[2], credentials.replacementPassword]];
    } else throw new Error("Password fields are ambiguous. Use the site’s own password manager or fill them manually.");
  } else throw new Error("Unknown fill action.");
  // Refuse hidden or cross-origin form-action overrides before placing any values in the page.
  if ([...form.querySelectorAll("[formaction]")].some(button => new URL(button.formAction, location.href).origin !== credentials.origin)) throw new Error("The form has a different submission destination.");
  if (assignments.some(([input, value]) => (input.maxLength > 0 && value.length > input.maxLength) || (input.minLength > 0 && value.length < input.minLength))) throw new Error("This site requires a different password length. Use its password manager to create a compatible replacement.");
  let submitButton;
  if (mode === "change_submit") {
    const candidates = [...form.querySelectorAll('button:not([type="button"]):not([type="reset"]),input[type="submit"]')].filter(button => !button.disabled && button.getClientRects().length > 0 && /^(?:change|update|save)(?: (?:my|your|new))? password$/i.test((button.textContent || button.value || "").trim()));
    if (candidates.length !== 1) throw new Error("A single explicit password-change button was not found. Use Fill password change and submit the page yourself.");
    submitButton = candidates[0];
  }
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  if (!setter) throw new Error("The browser cannot fill these fields.");
  for (const [input, value] of assignments) {
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }
  passwords[passwords.length - 1].focus();
  if (mode === "change_submit") {
    if (!form.checkValidity()) throw new Error("The site’s form validation did not accept these values. Review the page manually.");
    form.requestSubmit(submitButton);
    return { filled: assignments.length, mode, submitted: true, message: "Change submitted with your approval. Check the website’s result and save the credential before confirming completion in Talos." };
  }
  return { filled: assignments.length, mode, message: mode === "change" ? "Filled. Review the page and submit it yourself. Save the new password, then confirm the result in Talos." : "Login filled. Review and submit it yourself." };
  } catch (error) { return { filled: 0, mode, error: true, message: error instanceof Error ? error.message : "The form could not be filled." }; }
}
