/** The phone's Menu (components/MobileNavMenu.tsx) holds the account rows that used to live in the
 * avatar dropdown. The sheets those rows open (Admin Console, Report a Problem, Safety & Contact,
 * Reports) and the sign-out are still owned by AuthButton, which stays mounted with its trigger
 * hidden on a phone. The menu asks it to act with this window event, so each action runs the exact
 * code the avatar menu ran. Dispatch BEFORE closing the menu: the report screenshot is taken at
 * the tap, as it always was. */
export const ACCOUNT_ACTION_EVENT = "capstone:account-action";
export type AccountAction = "admin" | "reports" | "report" | "safety" | "signout";
export const requestAccountAction = (action: AccountAction) =>
  window.dispatchEvent(new CustomEvent<AccountAction>(ACCOUNT_ACTION_EVENT, { detail: action }));
