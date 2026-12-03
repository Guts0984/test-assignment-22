// The page shown when the app is not installed. `code` is validated before it gets here.
export const invitePage = (code: string | undefined): string => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Kitty invitation</title>
<style>
body{font:16px system-ui;margin:32px auto;max-width:420px;padding:0 16px;color:#14181f;background:#fff}
a.button{display:block;text-align:center;padding:14px;border-radius:10px;background:#1f6feb;color:#fff;text-decoration:none}
@media (prefers-color-scheme: dark){body{color:#f2f4f7;background:#101418}}
</style>
</head>
<body>
<h1>Kitty</h1>
${
  code
    ? `<p>You have been invited to share expenses with a group.</p>
<p><a class="button" href="kitty://invite/${code}">Open in Kitty</a></p>
<p>No app yet? Install Kitty, then open this link again.</p>`
    : '<p>This invitation link is not valid. Ask for a new one.</p>'
}
</body>
</html>`;
