---
# Starting point for a new project in Site Studio (Projects › + New).
# The Studio fills in the title, and {slug} in the page address becomes the file name.
# Edit this file, or use "Use these components for new projects…" under a project's
# components in the Studio, to change what new projects start with.
# The website never shows this file.
layout: projects
active: "no"
fullpage: "yes"
selected: false
homepage: false
excerpt: One line about the project, shown on its card
tags: VR
team_members: "Name | Name | Name"
permalink: projects/{slug}
# The page, top to bottom (see .pages.yml › projects › blocks for every type).
blocks:
  - type: title
  - type: team_names
  - type: banner
  - type: text
    text: Introduce the project in one or two sentences, what it is and why it matters.
  - type: image
    caption: A picture that shows the project
  - type: text
    title: About the project
    text: What the project is, who it is for and what question it explores.
  - type: text
    title: Process
    text: How it was made, from research and design to prototyping and testing.
  - type: gallery
    caption: Pictures from the process
  - type: video
    provider: youtube
  - type: text
    title: Outcomes
    text: What came out of it, such as the experience, findings, exhibitions, publications and awards.
  - type: team
    title: Team and credits
    members:
      - name: Name
        role: Role
---
