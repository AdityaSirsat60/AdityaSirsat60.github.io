# Site Studio builder: keeps Jekyll loaded and rebuilds the site on request.
#
# Started by studio/server.mjs as `bundle exec ruby studio/builder.rb` (in the site folder).
# It reads one command per line on stdin:
#   build   rebuild the site into _site
#   reload  re-read _config.yml, then rebuild
#   quit    stop
# and answers with one line per command:
#   @@STUDIO_DONE@@ <seconds>    or    @@STUDIO_ERROR@@ <JSON-encoded message>
#
# Unlike `jekyll serve`, this runs everything on a single thread with no file watcher.
# On Windows with Ruby 3.3, the watcher threads of `jekyll serve` crash with
# "method `inspect' called on hidden T_STRING object (NotImplementedError)".
# Keeping Jekyll loaded saves the start-up time on every rebuild.

require "jekyll"
require "json"

$stdout.sync = true
Jekyll.logger.log_level = :error

def make_site
  config = Jekyll.configuration(
    "config" => ["_config.yml", "studio/_config.studio.yml"],
    "quiet" => true
  )
  Jekyll::Site.new(config)
end

site = nil
begin
  site = make_site
  puts "@@STUDIO_READY@@"
rescue Exception => e # rubocop:disable Lint/RescueException
  puts "@@STUDIO_ERROR@@ #{JSON.generate("#{e.class}: #{e.message}")}"
end

while (line = $stdin.gets)
  command = line.strip
  break if command == "quit"
  next unless %w[build reload].include?(command)

  started = Time.now
  begin
    site = make_site if site.nil? || command == "reload"
    site.process
    puts "@@STUDIO_DONE@@ #{(Time.now - started).round(2)}"
  rescue Exception => e # rubocop:disable Lint/RescueException
    # Includes Liquid/Sass errors in the site and Ruby's NotImplementedError.
    puts "@@STUDIO_ERROR@@ #{JSON.generate("#{e.class}: #{e.message}")}"
    site = nil # start from a fresh site next time
  end
end
