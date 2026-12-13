import fs from 'fs';
import path from 'path';
import type { Plugin } from 'vite';

/**
 * 빌드할 때 실제로 번들에 들어간 npm 패키지를 모아 dist/licenses.txt 를 만든다.
 * MIT·Apache-2.0·ISC 등은 배포물에 저작권·라이선스 고지를 함께 넣어야 하는데,
 * 압축(minify) 과정에서 소스 안의 주석 고지가 지워지므로 별도 파일로 제공한다.
 * 앱 하단의 "오픈소스 라이선스" 링크가 이 파일을 연다.
 */

const LICENSE_FILE = /^(licen[cs]e|copying|notice)(\.(md|markdown|txt))?$/i;

/** 패키지에 라이선스 파일이 없을 때 쓰는 저작권자 표기 (Firebase SDK는 npm 패키지에 파일이 없음) */
const FALLBACK_COPYRIGHT: Record<string, string> = {
  firebase: 'Copyright Google LLC',
  '@firebase/': 'Copyright Google LLC',
};

/** 미리 묶인(pre-bundled) 배포본 안에 다른 패키지를 품고 있는 경우: jszip.min.js 안에 pako·lie·immediate 포함 */
const EMBEDDED: Record<string, string[]> = {
  jszip: ['pako', 'lie', 'immediate', 'setimmediate'],
};

interface PkgInfo {
  name: string;
  version: string;
  license: string;
  homepage?: string;
  texts: string[];
}

function findPackageRoot(file: string): string | null {
  let dir = path.dirname(file);
  while (dir !== path.dirname(dir)) {
    const pj = path.join(dir, 'package.json');
    if (fs.existsSync(pj) && path.basename(path.dirname(dir)).length > 0 && /node_modules/.test(dir)) {
      try {
        const j = JSON.parse(fs.readFileSync(pj, 'utf8'));
        if (j.name && j.version) return dir;
      } catch {
        /* 무시하고 위로 */
      }
    }
    dir = path.dirname(dir);
  }
  return null;
}

function readPkg(root: string): PkgInfo {
  const j = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  let license: string = j.license ?? '';
  if (typeof license === 'object' && license) license = (license as { type?: string }).type ?? '';
  if (!license && Array.isArray(j.licenses)) {
    license = j.licenses.map((l: { type?: string } | string) => (typeof l === 'string' ? l : l.type)).join(' OR ');
  }
  const texts = fs
    .readdirSync(root)
    .filter((f) => LICENSE_FILE.test(f))
    .sort()
    .map((f) => fs.readFileSync(path.join(root, f), 'utf8').trim());
  const homepage = typeof j.homepage === 'string' ? j.homepage : undefined;
  return { name: j.name, version: j.version, license: license || 'UNKNOWN', homepage, texts };
}

export function thirdPartyLicenses(options: { projectRoot: string }): Plugin {
  return {
    name: 'third-party-licenses',
    apply: 'build',
    generateBundle(_out, bundle) {
      const roots = new Set<string>();
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== 'chunk') continue;
        for (const id of Object.keys(chunk.modules)) {
          const file = id.replace(/^\0/, '').split('?')[0];
          if (!/node_modules/.test(file)) continue;
          const root = findPackageRoot(file);
          if (root) roots.add(root);
        }
      }

      for (const root of [...roots]) {
        const name = readPkg(root).name;
        for (const dep of EMBEDDED[name] ?? []) {
          const candidates = [path.join(root, 'node_modules', dep), path.join(options.projectRoot, 'node_modules', dep)];
          const found = candidates.find((c) => fs.existsSync(path.join(c, 'package.json')));
          if (found) roots.add(found);
        }
      }

      const pkgs = [...roots]
        .map(readPkg)
        .filter((p, i, all) => all.findIndex((q) => q.name === p.name && q.version === p.version) === i)
        .sort((a, b) => a.name.localeCompare(b.name));

      const apacheText = fs.readFileSync(path.join(options.projectRoot, 'scripts/licenses/Apache-2.0.txt'), 'utf8').trim();
      const ownLicense = fs.readFileSync(path.join(options.projectRoot, 'LICENSE'), 'utf8').trim();
      let needsApacheAppendix = false;

      const sections = pkgs.map((p) => {
        const head = `${p.name}@${p.version}  —  ${p.license}${p.homepage ? `\n${p.homepage}` : ''}`;
        let body: string;
        if (p.texts.length > 0) {
          body = p.texts.join('\n\n');
        } else {
          const fallback =
            FALLBACK_COPYRIGHT[p.name] ??
            Object.entries(FALLBACK_COPYRIGHT).find(([k]) => k.endsWith('/') && p.name.startsWith(k))?.[1];
          if (/apache-2\.0/i.test(p.license)) {
            needsApacheAppendix = true;
            body = `${fallback ? `${fallback}\n\n` : ''}Licensed under the Apache License, Version 2.0 (full text at the end of this file).`;
          } else {
            body = `${fallback ? `${fallback}\n\n` : ''}License: ${p.license}`;
          }
        }
        return `${'-'.repeat(78)}\n${head}\n${'-'.repeat(78)}\n\n${body}\n`;
      });

      const parts = [
        'HWPX-Drop — 오픈소스 라이선스 고지 / Open Source Notices',
        '',
        'HWPX-Drop 자체 소스 코드는 MIT 라이선스로 공개됩니다.',
        'Source: https://github.com/dnjsdb0605/hwpx',
        '',
        ownLicense,
        '',
        '“한글”, “HWP”, “HWPX”는 (주)한글과컴퓨터의 상표입니다. HWPX-Drop은 한글과컴퓨터와 관련이 없는',
        '독립 프로젝트이며, 한글과컴퓨터가 공개한 HWPX(OWPML) 문서 형식을 참고하여 개발하였습니다.',
        '',
        '',
        `이 앱의 웹 번들에는 아래 ${pkgs.length}개 오픈소스 패키지가 포함되어 있습니다.`,
        'This web app bundles the following open source packages.',
        'jszip은 MIT 또는 GPL-3.0 중 MIT 라이선스 조건으로 사용합니다.',
        'Web fonts (Noto Sans KR, JetBrains Mono, Plus Jakarta Sans) are loaded from Google Fonts under the SIL Open Font License 1.1.',
        '',
        ...sections,
      ];
      if (needsApacheAppendix) {
        parts.push(`${'='.repeat(78)}\nApache License, Version 2.0 — full text\n${'='.repeat(78)}\n\n${apacheText}\n`);
      }

      this.emitFile({ type: 'asset', fileName: 'licenses.txt', source: parts.join('\n') });
    },
  };
}
