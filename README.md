# IMXD Lab website

Source for **https://imxd.in**, the website of the IMXD Lab, IDC School of Design, IIT Bombay.

It is a [Jekyll](https://jekyllrb.com/) site built on the Minimal Mistakes theme and
published with GitHub Pages. Every push to `master` rebuilds the live site.

---

## 1. Run it on your computer

You need Ruby and Bundler installed. Then, from this folder:

```sh
bundle install                      # first time only
bundle exec jekyll serve --livereload
```

Open http://localhost:4000. With `--livereload` the page refreshes by itself when you
save a file. (`npm run dev` / `npm run hotdev` do the same thing.)

If the server stops with an error like *"hash representation was changed during
iteration"*, just stop it (Ctrl+C) and start it again.

---

## 2. What is where

### Top level: folders

| Path | What it is |
|---|---|
| `_pages/` | All standalone pages, including the homepage (About, Contact, Openings, showcases, …). See below. |
| `openings/` | One file per internship opening. See `openings/_HOW-TO.md`. |
| `_projects/` | One file per project (`/projects/...`) |
| `_people/` | One file per person, alumni and interns included (`Alumni/`). `roles:` decides where they appear on /people |
| `_publications/` | One file per publication (`/publications/...`) |
| `_activities/` | Workshops, talks, visits, awards, defences (`/activities`) |
| `_posts/` | Older blog/update posts (`/updates/`) |
| `_notes/` | Notes collection (test content) |
| `_data/` | Site settings and lists: `theme.yml` (colours, fonts), `homepage.yml`, `footer.yml`, `navigation.yml` (top menu), `courses.yml`, `people_page.yml`, `updates.yml`, `ui-text.yml`. See section 4. |
| `_layouts/` | Page templates (what a page looks like) |
| `_includes/` | Reusable pieces used inside templates (header, footer, cards, …) |
| `_sass/minimal-mistakes/` | Styles. Page-specific files such as `_openings.scss`, `_people.scss`, `_footer.scss` |
| `assets/` | Images (`assets/img/...`), documents, fonts, CSS and JS |
| `_internal-docs/` | Internal diagrams (IA, Jekyll flowchart). Kept in the repo, **not** published. |
| `.github/` | GitHub settings |

Folders starting with `_` are special to Jekyll: they are read while building, but not
copied to the site as-is.

### Top level: files (these must stay here)

These tools only look for their files in the root folder, so they can't be moved
into a subfolder.

| File | What it is | Edit it? |
|---|---|---|
| `_config.yml` | Site settings: title, menus, collections, defaults. Restart the server after editing. | Yes, carefully |
| `README.md` | This guide (not published on the site) | Yes |
| `CNAME` | Custom domain (imxd.in) for GitHub Pages | No |
| `Gemfile`, `Gemfile.lock` | Ruby packages Jekyll needs | Rarely |
| `minimal-mistakes-jekyll.gemspec` | Theme package description; the `Gemfile` reads it | No |
| `package.json`, `package-lock.json` | npm scripts (`npm run dev`, JS build) | Rarely |
| `banner.js` | Used by `npm run build:js` to stamp the theme's JS file | No |
| `Rakefile` | Theme's developer tasks | No |
| `staticman.yml` | Settings for Staticman comments (comments are currently off) | No |
| `LICENSE` | Theme licence | No |
| `shiva_gs_test.html` | Test page (`/shiva_gs_test.html`), kept on purpose | – |
| `.pages.yml` | Pages CMS settings: which fields the browser editor shows (section 4) | When adding a field |
| `.gitignore`, `.gitattributes`, `.editorconfig`, `.travis.yml` | Git and editor settings (hidden files) | No |

### Inside `_pages/`

Each page sets its own address with `permalink:` at the top, so **the folder a page is
in never changes its URL**.

| Folder | Pages | URLs |
|---|---|---|
| `_pages/main/` | index (homepage), about, activities, blog, contact, courses, openings, people, projects, publications, student-projects, 404 | `/`, `/about`, `/activities`, `/updates/`, `/contact`, `/courses`, `/openings`, `/people`, `/projects`, `/publications`, `/student-projects`, `/404.html` |
| `_pages/showcases/` | Course showcases `de677-showcase-2021` … `2026`, `de712-showcase-2024` … `2026` | Same as the file name, e.g. `/de677-showcase-2026` |
| `_pages/project-pages/` | manhole-project1, socialxrparty, unity-ar, artwo | `/manhole-project`, `/socialxrparty`, `/unity-ar`, `/artwo/` |
| `_pages/apps/` | archeck (AR Check app privacy policy) | `/apps/archeck/policy` |
| `_pages/internal/` | internalsites | `/sites` |
| `_pages/archive/` | indexold, scholar-remote (old versions, kept for reference) | `/indexold`, `/scholar-remote-old/` |
| `_pages/taxonomy/` | `categories/` and `tags/` archive pages | `/categories/<name>/`, `/tags/<name>/` |

---

## 3. Where things used to be (reorganised Nov 2026)

Every URL stayed the same; only the files moved.

| Before | Now |
|---|---|
| `index.md`, `about.md`, `activities.md`, `blog.md`, `contact.md`, `courses.md`, `openings.md`, `people.md`, `projects.md`, `publications.md`, `student-projects.md`, `404.md` (all at the top level) | `_pages/main/` |
| `de677-showcase-*.md`, `de712-showcase-*.md` | `_pages/showcases/` |
| `manhole-project1.md`, `socialxrparty.md`, `unity-ar.md`, `artwo.md` | `_pages/project-pages/` |
| `archeck.md` | `_pages/apps/` |
| `internalsites.md` | `_pages/internal/` |
| `indexold.md`, `scholar-remote.md` | `_pages/archive/` |
| `categories/*.md`, `tags/*.md` | `_pages/taxonomy/categories/`, `_pages/taxonomy/tags/` |
| `IMXD Docs/` | `_internal-docs/` (now private) |
| `index.html` (empty duplicate of the homepage) | Removed; the homepage is `_pages/main/index.md` |
| `aframe360.txt` (old code snippet) | Removed |
| `docs/` (the theme's own documentation) | Removed |

Old versions of anything removed are still in the git history.

---

## 4. Editing the site without touching code

### On your computer: IMXD Site Studio

A local editing website, with forms on the left and a live preview of the site on the right.

1. Double-click **`studio/Start Studio.bat`** (or run `npm start` in the `studio` folder).
   You need [Node.js](https://nodejs.org) and Ruby (see section 1). The first start
   installs what it needs.
2. Your browser opens **http://localhost:4000/__studio/** (the old address,
   localhost:4001, forwards there). The first preview build takes about 15 seconds.
3. Pick what to edit in the menu on the left and change it. Every change goes through
   three steps, with the buttons at the bottom left:
   - **Edit.** With **Live** on (top right), the preview updates a moment after you
     stop typing. A badge on the preview shows when it's updating and when it's done.
     The change is not final yet: **Revert all** undoes everything since the last save.
     (With Live off, the preview updates when you click Save.)
   - **Save** (or Ctrl+S). Keeps the changes on this computer.
   - **Publish…** Shows the saved changes, lets you untick any, and sends them to
     GitHub. imxd.in updates a minute or two later. If someone else published in the
     meantime (e.g. with Pages CMS), their changes are taken first. Publishing only
     works when this copy is on the `master` branch, and only touches the content
     files the studio edits.
4. Keep the black studio window open while you work. Close it to stop. Unsaved
   changes are still there (and can still be reverted) when you start it again.

Forms are arranged in **boxes that open and close**, and a project's form in **tabs**:
*Page* (its components), *Card and sharing* (what the card and link previews show),
*Where it appears*, *Awards*, *Course details* (only on course projects, which have no
*Page* tab because their page has its own layout) and *Settings* (kind of project, page
address, template, search engines). A dot on a tab means a value in it needs fixing.
Which settings go in which box and tab is set in `studio/studio.yml`; it only changes
the studio.

The **homepage** is a stack of typed blocks. **+ Add block** offers every type:
360° banner (one per page), image banner, text, focus blocks, recognitions bar,
video, buttons, featured projects, and updates and courses. Drag a block by **⠿** or
its name to move it (Alt+↑ / Alt+↓ from the keyboard), click its name to open its
settings, use its switch to hide it and ✕ to remove it. The top menu and footer are
pinned above and below: they're the same on every page and have their own forms.

**Project pages are made of components**, like the homepage blocks: *Title*,
*Team names*, *Banner image*, *Page text*, *Text*, *Image*, *Gallery*, *Video*,
*360° view*, *Image and text*, *Quote*, *Buttons*, *Team*, *Awards*, *Divider* and
*HTML / embed*. In a project's form, the **Page** tab lists them top to
bottom: click one to open its settings, drag it by **⠿** (or Alt+↑ / Alt+↓), use its
switch to hide it and ✕ to remove it; **+ Add component** offers every type. They are
saved as `blocks:` in the project's front matter and drawn by
`_includes/project-blocks.html`. *Title*, *Team names* and *Banner image* edit the
project's own settings (`title`, `team_members`, `banner_image1`); the title is also on
the card and in link previews, so it is in **Card and sharing** too and both stay the
same. *Awards* lists the awards and selections typed into it, or else the card's
recognition text from the **Awards** tab. A project without components shows its title, team names, banner image and
written text, as before, and the Studio lists those as its components.

**Page text** is the project's written text (the Markdown under the front matter). It
opens in a visual editor, as **sections**: each section starts with a heading and opens
and closes; drag it by **⠿** to move it with everything in it. Inside, type normally, use
the toolbar for paragraph style, bold, italic and links, and **+ Add** for text,
subheadings, lists, an image with caption, a gallery, a video, a 360° view, a button, a
divider or space. Parts the editor doesn't know (HTML layouts, other site code) appear as
code boxes and are kept exactly as written. **Source** shows the whole text as
Markdown/HTML. Other collections (activities, posts…) have the same editor as
**Page content**.

**New projects** start from `studio/templates/projects.md`: unpublished, with the
components *Title*, *Team names*, *Banner image*, *Text*, *Image*, *About the project*, *Process*, a *Gallery*, a *Video*,
*Outcomes* and *Team and credits*. To change that, build a project page the way you like
and click **Use these components for new projects…** under its components, or edit that
file to change what new projects start with (any collection can have one:
`studio/templates/<collection>.md`).

Lists of pages (Projects, People, …) can be searched, sorted (recently edited, title,
or date), filtered (published or not, kind, folder, …) and shown as a **list** or a
**grid** of pictures. The preview can show the site at **Desktop**, **Tablet**
(768 px) or **Phone** (412 px) width.

Only the values you changed are rewritten: comments, formatting and fields the forms
don't show stay exactly as they were.

Good to know:
- **Openings:** the box at the top of an opening says what the website shows and why.
  An opening closes by itself the day after its apply-by date, and a status label
  other than Automatic replaces "Accepting applications", even when "Open" is ticked.
- Upload images with **Choose… → Upload…** in any image field. They're saved under
  `assets/img/`, in the folder you're looking at.
- The studio reads its forms from `.pages.yml`, the same file Pages CMS uses (below),
  so both editors always show the same fields.
- Files you change outside the studio (VS Code, git pull) also update the preview. If
  it ever looks stale, click **Rebuild preview** at the bottom left.
- If the status at the bottom left shows a build problem, the last change broke the
  site build. Undo it or fix the value, and save again.
- The studio only accepts connections from this computer.
- The studio's code is in `studio/` and is not part of the published site.

### In the browser (Pages CMS)

1. Go to **https://app.pagescms.org** and sign in with a GitHub account that has write
   access to this repository.
2. Open this repository (branch `master`).
3. Pick what to edit from the sidebar: **Site settings** (theme, homepage, menu, footer),
   **Updates and lists**, **Projects**, **Course showcases**, **Publications**,
   **Activities**, **People**, **Posts**, **Openings**. Upload images under **Media**.
4. Save. Each save is a commit to `master`, and the live site updates a minute or two later.

The editor only shows the common fields. Fields it doesn't list (galleries, custom
sections) are kept when you save, but you have to edit those in the file itself.
The forms are configured in `.pages.yml`.

### Settings in one place (`_data/`)

The same settings, if you'd rather edit the files directly:

| File | What it controls |
|---|---|
| `_data/theme.yml` | Site colours (lab green, award gold, greys, text) and fonts. One change updates every page. |
| `_data/homepage.yml` | The homepage `blocks`, top to bottom. Each has a `type` (`banner_360`, `image_banner`, `text`, `focus_blocks`, `recognitions`, `video`, `buttons`, `featured_projects`, `updates_and_courses`), its own settings, and `hidden: true` to hide it. The types and their settings are listed in `.pages.yml` |
| `_data/footer.yml` | Footer links (and where rows break on phones and computers), social icons, copyright name |
| `_data/navigation.yml` | Top menu |
| `_data/people_page.yml` | People page sections: title, which role they show, card style, order |
| `_data/updates.yml`, `_data/courses.yml` | Homepage Updates and Courses lists (`active: "yes"` to show) |

In page templates and pages, use the theme colours as `var(--imxd-primary)`,
`var(--imxd-accent)`, `var(--imxd-surface)` and so on, not hex codes, so they follow
`theme.yml`.

---

## 5. Common tasks

**Add or close an internship opening:** edit a file in `openings/`. The Openings page
builds itself from those files, and openings close by themselves after their deadline.
Full guide: `openings/_HOW-TO.md`.

**Add an activity** (workshop, talk, visit, award, …): copy a recent file in
`_activities/` (e.g. `visit-kulfi-collective2026.md`), change the details, and put its
photos in `assets/img/activities/...`. The card thumbnail is a 200×200 image named
`icon-pub-<name>.jpg`.

**Add a project:** in the studio, **Projects → + New** (it starts from the project
template, unpublished); or copy a file in `_projects/`. Put its images in
`assets/img/projects/<ProjectName>/`. Course work goes in `_projects/course-outcomes/`;
retired projects are in `_projects/Inactive/`. Tick **Selected project** to list it
under Selected Projects on the All Projects page, and **Featured project** to show it
on the homepage (older files write these as `"true"`/`"false"`; both work).

**Add a person:** everyone (team, students, faculty, alumni, interns) is one file in
`_people/`. Copy a file there (or use **People → + New** in the studio), add their
photo under `assets/img/people/`, and list where they appear with `roles:`, e.g.
`roles: [past-student, past-intern]`. Roles: `team`, `student`, `faculty`,
`past-researcher`, `past-student`, `past-intern`. Someone who moves on just gets
new roles. The People page sections and their order are in `_data/people_page.yml`.

**Add a publication:** copy a file in `_publications/`.

**Change the top menu:** edit `_data/navigation.yml`.

**Add a course showcase:** copy a file in `_pages/showcases/` (e.g. `de677-showcase-2026.md`)
and change, at the top:
`title`, `permalink`, `showcase_projects` (the `year:` value the course projects use, e.g.
`"2027_1"`), `showcase_label` (e.g. `"Autumn 2027"`), `showcase_date`, `pano_image`,
`filters` and the header teaser. The text below the `---` is the intro. That's all: the
"previous years" list on every showcase updates itself. No layout or include to copy.

**Add a full-screen 360° page:** use `layout: panofullscreen` and set `pano_image:`.

**Add an event/workshop showcase** (like IndiaHCI or the Parul workshop): use
`layout: showcase-event`. See the comment at the top of `_layouts/showcase-event.html`.

**Add a new standalone page:** create it in the matching `_pages/` subfolder and give it
a `permalink:` (e.g. `permalink: /my-page`). Without a permalink its URL would depend on
the folder.

---

## 6. Good to know

- Colours: change them in `_data/theme.yml`, not in the `.scss` files.
- Styles for one page go in that page's file in `_sass/minimal-mistakes/`. Avoid
  changing shared rules (like `#page-title`), which affect every page.
- Images: keep them reasonably small (about 1600px wide for photos) so pages load fast.
- After editing `_config.yml`, restart the local server; it doesn't reload that file.
- Check the page on a phone width too; most pages have mobile-specific styles.
