# Loaded only by the Site Studio preview (see studio/_config.studio.yml).
# GitHub Pages never loads it. After each build it writes _site/studio-urls.json,
# which maps every source file to its page address, so the studio can show
# the page you're editing.
require "json"

Jekyll::Hooks.register :site, :post_write do |site|
  map = {}
  site.collections.each_value do |collection|
    collection.docs.each { |doc| map[doc.relative_path] = doc.url }
  end
  site.pages.each { |page| map[page.relative_path] = page.url }
  File.write(File.join(site.dest, "studio-urls.json"), JSON.generate(map))
end
