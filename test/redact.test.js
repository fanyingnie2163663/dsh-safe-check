import test from 'node:test'
import assert from 'node:assert/strict'
import { makeFingerprint, redactExcerpt, redactSecret, redactText, sanitizeDiagnosticText } from '../lib/redact.js'

test('redactSecret keeps head/tail for long values and shortens short values', () => {
  const long = redactSecret('sk-abc1234567890xyz8a9f')
  assert.ok(long.includes('****'))
  assert.ok(long.startsWith('sk-a'))
  assert.ok(long.endsWith('8a9f'))
  assert.equal(long.includes('1234567890'), false)
  assert.equal(redactSecret('abc'), 'ab****')
  assert.equal(redactSecret(''), '****')
})

test('redactExcerpt masks secrets, webhooks, paths, emails and phones', () => {
  const raw = "const key = 'sk-abc1234567890xyz8a9f'; const hook = 'https://open.feishu.cn/open-apis/bot/v2/hook/abc123def456'; path = 'C:\\Users\\Administrator\\secret\\app.js'; mail 'alice@corp-mail.com'; tel 13812345678"
  const out = redactExcerpt(raw, 400)
  assert.equal(out.includes('sk-abc1234567890xyz8a9f'), false)
  assert.ok(out.includes('****'))
  assert.equal(out.includes('abc123def456'), false)
  assert.equal(out.includes('Administrator'), false)
  assert.ok(out.includes('C:\\Users\\<user>\\'))
  assert.equal(out.includes('alice@corp-mail.com'), false)
  assert.ok(out.includes('a***@corp-mail.com'))
  assert.equal(out.includes('13812345678'), false)
  assert.ok(out.includes('138****5678'))
})

test('redactExcerpt bounds length with ellipsis', () => {
  const out = redactExcerpt('x'.repeat(300), 50)
  assert.ok(out.length <= 50)
  assert.ok(out.endsWith('…'))
})

test('sanitizeDiagnosticText removes absolute paths and bounds output', () => {
  const text = sanitizeDiagnosticText('读取失败: F:\\工作区\\dsh-safe-check\\lib\\index.js 与 /Users/alice/project/file.js 与 /home/bob/x')
  assert.equal(text.includes('F:\\工作区'), false)
  assert.equal(text.includes('alice'), false)
  assert.equal(text.includes('bob'), false)
  assert.ok(text.includes('<local-path>'))
  assert.equal(sanitizeDiagnosticText('a\nb\nc'), 'a b c')
})

test('makeFingerprint is stable 16-hex and input sensitive', () => {
  const a = makeFingerprint('plugin::x', 'RULE', 'lib/a.js', 10)
  const b = makeFingerprint('plugin::x', 'RULE', 'lib/a.js', 10)
  const c = makeFingerprint('plugin::x', 'RULE', 'lib/a.js', 11)
  assert.match(a, /^[0-9a-f]{16}$/)
  assert.equal(a, b)
  assert.notEqual(a, c)
})

test('redactText covers file URI, UNC, forward-slash windows paths, POSIX boundaries and extra secrets', () => {
  const fileUri = redactText('open file:///C:/Users/alice/app.js now')
  assert.equal(fileUri.includes('alice'), false)
  assert.ok(fileUri.includes('<local-path>'))
  const unc = redactText('share \\\\fileserver\\team\\secret\\a.txt end')
  assert.equal(unc.includes('fileserver'), false)
  assert.ok(unc.includes('<local-path>'))
  const fwdUser = redactText('path C:/Users/bob/project/index.js')
  assert.equal(fwdUser.includes('bob'), false)
  assert.ok(fwdUser.includes('C:/Users/<user>'))
  const fwdAbs = redactText('path D:/work/build/out.txt')
  assert.equal(fwdAbs.includes('work/build'), false)
  assert.ok(fwdAbs.includes('<local-path>'))
  assert.equal(redactText('lib/tmp/foo.js'), 'lib/tmp/foo.js')
  assert.equal(redactText('see https://cdn.example.com/var/logo.png'), 'see https://cdn.example.com/var/logo.png')
  assert.equal(redactText('/srv/app/data.json').includes('<local-path>'), true)
  assert.equal(redactText('git@github.com:org/repo.git'), 'git@github.com:org/repo.git')
  const g = redactText('AIza' + 'A'.repeat(35) + ' and npm_' + 'b'.repeat(24) + ' and -----BEGIN PGP PRIVATE KEY BLOCK-----')
  assert.equal(g.includes('A'.repeat(35)), false)
  assert.equal(g.includes('b'.repeat(24)), false)
  assert.equal(g.includes('-----BEGIN PGP PRIVATE KEY BLOCK-----'), false)
})
