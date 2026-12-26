/** The menu's pages, in the order the front page lists them. */
export const PAGES = {
  campaign: { name: 'Campaign' },
  trail: { name: "Commander's Trail" },
  missions: { name: 'Missions' },
  skirmish: { name: 'Skirmish' },
  more: { name: 'Training and more' },
} as const;

export type MenuPage = keyof typeof PAGES;

/** The page an address names (`#skirmish`), or null for the front page. */
export function pageOf(hash: string): MenuPage | null {
  const key = hash.replace(/^#/, '');
  return Object.prototype.hasOwnProperty.call(PAGES, key) ? (key as MenuPage) : null;
}

/**
 * The one big button on the front page: pick up where you left off if there is anywhere, learn the game if you never
 * have, and otherwise start the campaign.
 */
export function frontDoor(you: { saved: boolean; campaign: boolean; played: boolean }): 'continue' | 'campaign' | 'training' | 'begin' {
  if (you.saved) return 'continue';
  if (you.campaign) return 'campaign';
  return you.played ? 'begin' : 'training';
}
