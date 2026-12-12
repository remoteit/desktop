# Where a new feature goes

The sidebar lists the sections (`frontend/src/helpers/navSections.ts`). A section with several pages is a group: its name opens and closes the list of its pages beneath it, and goes nowhere; only a page is a link. One group is open at a time. It starts as the group of the page you are on, and opening another closes it; the section you are in stays marked (bold while open, selected while closed). A section with one page shows none, and its name opens that page. The pages are not indented: their icons and names line up with the sections'. A thin rule runs above and below them, the top one rising into a small caret under the open section's icon, with extra space before the next section; rules and caret are the same 1 px `grayLight` line as the border between the organizations rail and the sidebar. Opening a group, or moving to a page in another section, closes the old group and opens the new one together, like an accordion (MUI `Collapse`, 200 ms); nothing animates on first load, between pages of the same section, or when the system asks for reduced motion. Each page takes the full width and is titled with its own name ("Exits", not "Network"). When the sidebar is hidden, the same list sits in the menu drawer, which stays open until you pick a page. URLs do not change: a section is a way in, not a route tree.

On a phone the bottom bar has This device (apps only), Devices, Network and More. Tapping a section opens the page last used in it (its first page until then); tapping the section you are already in goes back to its first page. There is no page that only lists a section's pages: the section's other pages are in the menu drawer, under the section's name, and every page of a section is headed by the menu button. A back arrow shows only on a page with a parent (a device, back to the list). More lists the other sections and the footer; a section with several pages opens them in place there, as in the sidebar, and More stays open until a page is picked. A section with one page opens that page directly. The bar marks the section of the page you are on, and More for everything else.

Tabs inside a page stay tabs: a device's tabs, a network's Map, Devices and People, and Scripts, Runs and Files.

Place new work by this table.

| Section | Pages | Lands on |
| --- | --- | --- |
| This device | none (apps only) | This device |
| Devices | Devices, Connections, Services | Devices |
| Network | Networks, Exits, Public addresses, Proxy servers | Networks |
| Fleet | Products, Scripts, Apps, Logs, Partner stats (partners only) | Products when the account has one, else Scripts |
| Organization | none (one page: Organization) | Organization |
| AI | Connect AI, Agent | Connect AI |
| footer | Announcements, Help, Settings | |

## Rules

1. A new feature joins an existing section and page first. It gets its own page only when no existing page fits, and its own section almost never.
2. A page a person cannot use (plan, role, platform) is hidden by its gate in `navSections.ts`; a section with no page left is hidden.
3. Set-once and operator settings go under Settings, Advanced. Keep them away from the controls people use every day.
