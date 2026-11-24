import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const baselinePath = path.join(root, 'scripts', 'arch-baseline.json');

const MAX_LINES_SOFT = 350;
const MAX_LINES_HARD = 450;

const failures = [];
const warnings = [];

function fail(message) {
  failures.push(message);
}

function warn(message) {
  warnings.push(message);
}

function loadBaseline() {
  if (!fs.existsSync(baselinePath)) {
    return { maxLines: {} };
  }
  const raw = JSON.parse(fs.readFileSync(baselinePath, 'utf8'));
  return {
    maxLines: raw.maxLines && typeof raw.maxLines === 'object' ? raw.maxLines : {},
  };
}

function isSourceFile(name) {
  if (!(name.endsWith('.ts') || name.endsWith('.tsx'))) return false;
  if (name.endsWith('.test.ts') || name.endsWith('.test.tsx') || name.endsWith('.d.ts')) return false;
  return true;
}

function walkSrc(dirRel) {
  const base = path.join(root, dirRel);
  if (!fs.existsSync(base)) return [];
  const results = [];
  const stack = [base];
  while (stack.length) {
    const current = stack.pop();
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (isSourceFile(entry.name)) {
        results.push(path.relative(root, full).split(path.sep).join('/'));
      }
    }
  }
  return results.sort();
}

function resolveImportTarget(relPath, specifier, fileSet) {
  let candidateBase = null;
  if (specifier.startsWith('@/')) {
    candidateBase = 'src/' + specifier.slice(2);
  } else if (specifier.startsWith('./') || specifier.startsWith('../')) {
    candidateBase = path.posix.normalize(path.posix.join(path.posix.dirname(relPath), specifier));
  } else {
    return null;
  }

  const candidates = [
    candidateBase,
    `${candidateBase}.ts`,
    `${candidateBase}.tsx`,
    `${candidateBase}/index.ts`,
    `${candidateBase}/index.tsx`,
  ];

  for (const candidate of candidates) {
    if (fileSet.has(candidate)) return candidate;
  }
  return candidateBase;
}

function parseLocalImports(relPath, content, fileSet) {
  const imports = [];
  const pattern =
    /(?:import|export)\s+(?:type\s+)?(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g;
  for (const match of content.matchAll(pattern)) {
    const raw = match[1] || match[2];
    if (!raw) continue;
    const resolved = resolveImportTarget(relPath, raw, fileSet);
    if (resolved) imports.push(resolved);
  }
  return imports;
}

function checkCycles(graph) {
  const visited = new Set();
  const inStack = new Set();
  const seenCycles = new Set();

  function dfs(node, trail) {
    if (inStack.has(node)) {
      const cycle = [...trail.slice(trail.indexOf(node)), node].join(' -> ');
      if (!seenCycles.has(cycle)) {
        seenCycles.add(cycle);
        fail(`Circular dependency terdeteksi: ${cycle}`);
      }
      return;
    }
    if (visited.has(node)) return;
    visited.add(node);
    inStack.add(node);
    for (const next of graph.get(node) || []) {
      if (graph.has(next)) dfs(next, [...trail, node]);
    }
    inStack.delete(node);
  }

  for (const node of graph.keys()) {
    dfs(node, []);
  }
}

function checkLayerBoundaries(rel, imports) {
  for (const target of imports) {
    if (rel.startsWith('src/lib/')) {
      if (
        target.startsWith('src/app/') ||
        target.startsWith('src/domains/') ||
        target.startsWith('src/features/') ||
        target.startsWith('src/components/')
      ) {
        fail(`Pelanggaran layer: ${rel} tidak boleh meng-import ${target}`);
      }
    }

    if (rel.startsWith('src/domains/')) {
      if (
        target.startsWith('src/app/') ||
        target.startsWith('src/features/') ||
        target.startsWith('src/components/')
      ) {
        fail(`Pelanggaran layer: ${rel} tidak boleh meng-import ${target}`);
      }
    }

    if (rel.startsWith('src/components/ui/')) {
      if (
        target.startsWith('src/app/') ||
        target.startsWith('src/domains/') ||
        target.startsWith('src/features/')
      ) {
        fail(`Pelanggaran layer: ${rel} tidak boleh meng-import ${target}`);
      }
    }

    if (rel.startsWith('src/features/')) {
      if (target.startsWith('src/app/')) {
        fail(`Pelanggaran layer: ${rel} tidak boleh meng-import ${target}`);
      }
    }
  }
}

function checkFileSizes(files, lineCounts, baselineMaxLines) {
  const seenBaseline = new Set();

  for (const rel of files) {
    const lines = lineCounts.get(rel) || 0;
    const baselineLimit = baselineMaxLines[rel];

    if (baselineLimit !== undefined) {
      seenBaseline.add(rel);
      if (lines > baselineLimit) {
        fail(
          `File legacy bertambah besar: ${rel} (${lines} baris > baseline ${baselineLimit}). Pecah modul, jangan menambah baris.`
        );
      } else if (lines <= MAX_LINES_HARD) {
        warn(
          `${rel} sudah turun ke ${lines} baris (<= ${MAX_LINES_HARD}). Hapus dari scripts/arch-baseline.json!`
        );
      }
      continue;
    }

    if (lines > MAX_LINES_HARD) {
      fail(
        `File melebihi batas keras ${MAX_LINES_HARD} baris: ${rel} (${lines} baris). Pecah menjadi modul lebih kecil.`
      );
    } else if (lines > MAX_LINES_SOFT) {
      warn(`File mendekati batas ukuran (${lines}/${MAX_LINES_HARD} baris): ${rel}`);
    }
  }

  for (const rel of Object.keys(baselineMaxLines)) {
    if (!seenBaseline.has(rel)) {
      warn(`Entri baseline sudah tidak ada di disk: ${rel}. Hapus dari scripts/arch-baseline.json.`);
    }
  }
}

function countLines(content) {
  if (!content) return 0;
  return content.endsWith('\n')
    ? content.slice(0, -1).split('\n').length
    : content.split('\n').length;
}

function main() {
  const baseline = loadBaseline();
  const files = walkSrc('src');
  const fileSet = new Set(files);
  const graph = new Map();
  const lineCounts = new Map();

  for (const rel of files) {
    const content = fs.readFileSync(path.join(root, rel), 'utf8');
    const lines = countLines(content);
    lineCounts.set(rel, lines);

    const imports = parseLocalImports(rel, content, fileSet);
    graph.set(rel, imports);
    checkLayerBoundaries(rel, imports);
  }

  checkCycles(graph);
  checkFileSizes(files, lineCounts, baseline.maxLines);

  const legacyCount = Object.keys(baseline.maxLines).length;
  console.log(
    `[check:arch] Diperiksa ${files.length} file non-test di src/ (${legacyCount} file dalam ratchet baseline).`
  );

  if (warnings.length > 0) {
    console.log(`\nPeringatan (${warnings.length}):`);
    for (const w of warnings) console.log(`  - ${w}`);
  }

  if (failures.length > 0) {
    console.error(`\nGAGAL (${failures.length}):`);
    for (const f of failures) console.error(`  - ${f}`);
    process.exit(1);
  }

  console.log('[check:arch] OK — semua aturan arsitektur terpenuhi.');
}

main();
