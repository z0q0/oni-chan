// Runs inside GitHub Actions: tells the launcher which repository to take updates from.
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const repo = process.env.GITHUB_REPOSITORY || '';
if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) { console.error('GITHUB_REPOSITORY is missing'); process.exit(1); }
fs.writeFileSync(path.join(root, 'launcher/build-info.json'), JSON.stringify({ repo, branch: process.env.GITHUB_REF_NAME || 'main' }));
const p = path.join(root, 'package.json'), pkg = JSON.parse(fs.readFileSync(p, 'utf8'));
const [a, b] = pkg.version.split('.');
pkg.version = `${a}.${b}.${process.env.GITHUB_RUN_NUMBER || 0}`;
const [owner, name] = repo.split('/');
pkg.build.publish = [{ provider: 'github', owner, repo: name, releaseType: 'release' }];
fs.writeFileSync(p, JSON.stringify(pkg, null, 2));
console.log('Building', pkg.version, 'for', repo);
