Pod::Spec.new do |s|
  s.name           = 'BackgroundUpload'
  s.version        = '0.1.0'
  s.summary        = 'Receipt uploads on a background URLSession'
  s.description    = s.summary
  s.license        = 'MIT'
  s.author         = 'kitty'
  s.homepage       = 'https://example.invalid'
  s.platforms      = { :ios => '15.1' }
  s.source         = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '**/*.swift'
end
