# Family Tree

A private family health tree. Each person is a node in a top-down tree with straight connector lines on a white, hand-drawn (Excalidraw-like) canvas. Paternal and maternal families sit in shaded boxes, and each person's conditions and traits are listed under their node. Track conditions and traits per person and see who in the family shares them.

## Use

- **Sign in** with email and password. Data is private to your account (Supabase row-level security).
- **Add a person:** the Add button, the `A` key, or double-click empty space.
- **Edit:** click a person. The side panel saves as you type.
- **Connect:** the Connect button (`C`), tap one person, then another, and pick parent / child / spouse / sibling. Or use the Connections row in the side panel.
- **Delete:** "Delete person" in the panel, or × next to a connection.
- **Patterns:** click a condition or trait in the left list (or on a chip) to highlight everyone who has it.
- **Export:** the Export button downloads every person and connection as a CSV file.
- **Import:** the Import button reads a CSV in the same format. It shows a preview of new people, changes and new connections, and asks before it saves. Nothing is deleted.
- Drag the background to pan, scroll or pinch to zoom, `F` to fit.

## Stack

Static site (no build step): `index.html`, `styles.css`, `app.js`.
Library loads from jsDelivr: `@supabase/supabase-js`. The tree layout is built in.
Font: Virgil from the Excalidraw npm package via jsDelivr (SIL Open Font License).

## Data (Supabase)

- `ft_people`: name, relation, side, age, conditions[], traits[], notes, is_me
- `ft_links`: source, target, kind (`parent` = source is parent of target, `spouse`, `sibling`)
- Row-level security: every row has `owner_id`; users can only read and write their own rows. The `anon` role has no access.
