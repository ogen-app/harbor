// The item page's Next button walks the list the admin opened it from. The
// inbox saves its loaded rows' ids when it opens one; the item page reads them
// back. sessionStorage keeps it per tab and drops it with the tab.

const KEY = "harbor.feedback.nav";

export function rememberNav(ids: string[]) {
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify(ids));
  } catch {
    // Blocked storage: Next just isn't offered.
  }
}

// nextAfter returns the id after ref in the remembered list, or "".
export function nextAfter(ref: string): string {
  try {
    const ids = JSON.parse(window.sessionStorage.getItem(KEY) ?? "[]") as string[];
    const i = ids.findIndex((id) => id.toLowerCase() === ref.toLowerCase());
    return i >= 0 && i + 1 < ids.length ? ids[i + 1] : "";
  } catch {
    return "";
  }
}
