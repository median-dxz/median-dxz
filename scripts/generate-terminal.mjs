import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const USERNAME = process.env.GITHUB_USERNAME || "median-dxz";
const TOKEN = process.env.GITHUB_TOKEN;
const BIO =
  process.env.PROFILE_BIO ||
  "君の指先で舞っている電光は、私の今生に変わらない信仰";
const OUT_DIR = process.env.OUT_DIR || "dist";

if (!TOKEN) {
  throw new Error("Missing GITHUB_TOKEN environment variable.");
}

const QUERY = `
query($login: String!) {
  user(login: $login) {
    followers { totalCount }
    pullRequests { totalCount }
    issues { totalCount }
    repositories(
      first: 100
      ownerAffiliations: OWNER
      isFork: false
      orderBy: { field: STARGAZERS, direction: DESC }
    ) {
      totalCount
      nodes {
        stargazerCount
        languages(first: 6, orderBy: { field: SIZE, direction: DESC }) {
          edges {
            size
            node { name color }
          }
        }
      }
    }
    contributionsCollection {
      totalCommitContributions
      restrictedContributionsCount
      totalRepositoryContributions
    }
  }
}
`;

async function fetchStats() {
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      "Content-Type": "application/json",
      "User-Agent": "median-dxz-profile-stats",
    },
    body: JSON.stringify({ query: QUERY, variables: { login: USERNAME } }),
  });

  if (!res.ok) {
    throw new Error(`GitHub GraphQL HTTP ${res.status}: ${await res.text()}`);
  }
  const json = await res.json();
  if (json.errors?.length) {
    throw new Error(`GitHub GraphQL errors: ${JSON.stringify(json.errors)}`);
  }

  const u = json.data.user;
  const nodes = u.repositories.nodes || [];
  const totalStars = nodes.reduce((sum, r) => sum + (r.stargazerCount || 0), 0);

  // 仅聚合语言字节占比，不输出任何私有仓库名称
  const langBytes = new Map();
  for (const repo of nodes) {
    for (const edge of repo.languages?.edges || []) {
      const name = edge.node.name;
      const prev = langBytes.get(name) || {
        size: 0,
        color: edge.node.color || "#8b949e",
      };
      langBytes.set(name, { size: prev.size + edge.size, color: prev.color });
    }
  }

  const topLangs = [...langBytes.entries()]
    .sort((a, b) => b[1].size - a[1].size)
    .slice(0, 4);
  const langTotal = topLangs.reduce((s, [, v]) => s + v.size, 0) || 1;

  const contrib = u.contributionsCollection;
  const publicCommits = contrib.totalCommitContributions || 0;
  const privateCommits = contrib.restrictedContributionsCount || 0;

  return {
    followers: u.followers.totalCount,
    prs: u.pullRequests.totalCount,
    issues: u.issues.totalCount,
    repos: u.repositories.totalCount,
    stars: totalStars,
    publicCommits,
    privateCommits,
    totalCommits: publicCommits + privateCommits,
    contributedRepos: contrib.totalRepositoryContributions || 0,
    topLangs: topLangs.map(([name, info]) => ({
      name,
      color: info.color,
      pct: Math.round((info.size / langTotal) * 100),
    })),
  };
}

function esc(s) {
  return String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function makeBar(pct, width = 8) {
  const filled = Math.max(0, Math.min(width, Math.round((pct / 100) * width)));
  return "█".repeat(filled) + "░".repeat(width - filled);
}

const THEMES = {
  dark: {
    bg: "#1a1b26",
    chrome: "#16161e",
    border: "#292e42",
    text: "#a9b1d6",
    muted: "#565f89",
    accent: "#7aa2f7",
    ok: "#9ece6a",
    key: "#bb9af7",
    warn: "#e0af68",
  },
  light: {
    bg: "#f6f8fa",
    chrome: "#eaeef2",
    border: "#d0d7de",
    text: "#24292f",
    muted: "#57606a",
    accent: "#0969da",
    ok: "#1a7f37",
    key: "#8250df",
    warn: "#9a6700",
  },
};

function renderSvg(stats, mode) {
  const t = THEMES[mode];
  const commitsText =
    stats.privateCommits > 0
      ? `${stats.totalCommits} (${stats.publicCommits} pub + ${stats.privateCommits} priv)`
      : `${stats.publicCommits}`;

  const langText = stats.topLangs
    .slice(0, 3)
    .map((l) => `${esc(l.name)} ${makeBar(l.pct, 8)} ${l.pct}%`)
    .join("   ");

  const updatedAt = new Date().toISOString().slice(0, 10);

  const lines = [
    `<tspan fill="${t.ok}">➜</tspan> <tspan fill="${t.accent}">~</tspan> gh stats --user ${esc(USERNAME)}`,
    `<tspan fill="${t.key}">bio</tspan>      : ${esc(BIO)}`,
    `<tspan fill="${t.key}">commits</tspan>  : <tspan fill="${t.ok}" font-weight="700">${esc(commitsText)}</tspan>  <tspan fill="${t.muted}">(last 1y)</tspan>`,
    `<tspan fill="${t.key}">github</tspan>   : stars <tspan font-weight="700">${stats.stars}</tspan> · prs <tspan font-weight="700">${stats.prs}</tspan> · issues <tspan font-weight="700">${stats.issues}</tspan> · followers <tspan font-weight="700">${stats.followers}</tspan>`,
    `<tspan fill="${t.key}">repos</tspan>    : ${stats.repos} owned · contributed to ${stats.contributedRepos}`,
    `<tspan fill="${t.key}">langs</tspan>    : <tspan fill="${t.warn}">${langText}</tspan>`,
    `<tspan fill="${t.ok}">➜</tspan> <tspan fill="${t.accent}">~</tspan> <tspan fill="${t.muted}"># updated ${updatedAt}</tspan> <tspan class="cursor" fill="${t.accent}">█</tspan>`,
  ];

  const width = 760;
  const height = 248;
  const lineStartY = 72;
  const lineStep = 26;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(USERNAME)} terminal GitHub stats">
  <style>
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "PingFang SC", "Microsoft YaHei", monospace; font-size: 13px; }
    .chrome-text { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 12px; }
    .line { opacity: 0; animation: fadeIn 0.25s ease forwards; }
    .cursor { animation: blink 1s steps(1) infinite; }
    @keyframes fadeIn { from { opacity: 0; } to { opacity: 1; } }
    @keyframes blink { 0%, 49% { opacity: 1; } 50%, 100% { opacity: 0; } }
    @media (prefers-reduced-motion: reduce) {
      .line { opacity: 1; animation: none; }
      .cursor { animation: none; }
    }
  </style>

  <rect x="0.75" y="0.75" width="${width - 1.5}" height="${height - 1.5}" rx="12" fill="${t.bg}" stroke="${t.border}" stroke-width="1.5"/>
  <path d="M 1 12 A 11 11 0 0 1 12 1 L ${width - 12} 1 A 11 11 0 0 1 ${width - 1} 12 L ${width - 1} 36 L 1 36 Z" fill="${t.chrome}"/>
  <line x1="1" y1="36" x2="${width - 1}" y2="36" stroke="${t.border}" stroke-width="1"/>

  <circle cx="22" cy="18.5" r="5" fill="#ff5f56"/>
  <circle cx="38" cy="18.5" r="5" fill="#ffbd2e"/>
  <circle cx="54" cy="18.5" r="5" fill="#27c93f"/>
  <text x="${width / 2}" y="22.5" text-anchor="middle" class="chrome-text" fill="${t.muted}">${esc(USERNAME)}@github: ~</text>
  <text x="${width - 18}" y="22.5" text-anchor="end" class="chrome-text" fill="${t.muted}">zsh</text>

  ${lines
    .map(
      (content, i) =>
        `<text x="22" y="${lineStartY + i * lineStep}" class="mono line" fill="${t.text}" style="animation-delay: ${i * 0.14}s">${content}</text>`,
    )
    .join("\n  ")}
</svg>
`;
}

const stats = await fetchStats();
mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(join(OUT_DIR, "terminal-dark.svg"), renderSvg(stats, "dark"), "utf8");
writeFileSync(join(OUT_DIR, "terminal-light.svg"), renderSvg(stats, "light"), "utf8");
console.log(`Generated terminal SVGs for ${USERNAME} (${stats.totalCommits} commits).`);
