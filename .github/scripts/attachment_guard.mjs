/**
 * Downloadable-file guard for `.github/workflows/attachment-guard.yml`.
 *
 * Spam accounts reply to bug reports with a "diagnostic tool" or "fix" as a zip attachment. When someone outside
 * the project posts an archive or program attached to GitHub, or a direct link to a program on any site, this
 * deletes the comment (an issue or discussion body has the links taken out instead, since a workflow can't delete
 * those) and posts a notice. The notice matters because GitHub has already emailed the comment, link included, to
 * everyone watching the thread.
 */

/** Archives count only when attached to GitHub itself: track and mod requests link archives on other sites. */
export const ARCHIVE_EXTENSIONS = ["zip", "rar", "7z", "tar", "gz", "tgz", "xz", "bz2", "zst", "cab"];

/** Programs and installers count on any site. */
export const EXECUTABLE_EXTENSIONS = [
  "exe", "msi", "msix", "appx", "scr", "bat", "cmd", "ps1", "vbs", "vbe", "jse", "wsf", "hta", "lnk", "pif",
  "jar", "apk", "dmg", "pkg", "iso", "appimage",
];

const ARCHIVES = new Set(ARCHIVE_EXTENSIONS);
const EXECUTABLES = new Set(EXECUTABLE_EXTENSIONS);

/** People with a role in the repo or a merged commit. Everyone else (NONE, FIRST_TIMER, ...) is checked. */
const TRUSTED_ASSOCIATIONS = new Set(["OWNER", "MEMBER", "COLLABORATOR", "CONTRIBUTOR"]);

const OWN_ORG = "librecorsa";
const OWN_DOMAIN = "librecorsa.org";

// Stops at whitespace, quotes and the brackets that close a Markdown link or an HTML attribute.
const URL_RE = /https?:\/\/[^\s<>()[\]"'`]+/gi;

const extensionOf = (name) => {
  const dot = name.lastIndexOf(".");
  return dot < 0 ? "" : name.slice(dot + 1).toLowerCase();
};

const safeDecode = (s) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

/** A file uploaded to GitHub through the comment box: user-attachments/files/..., <owner>/<repo>/files/..., or its storage host. */
function isGitHubAttachment(host, segments) {
  if (host === "github.com") {
    if (segments[0] === "user-attachments" && segments[1] === "files") return true;
    return segments.length >= 4 && segments[2] === "files";
  }
  return host.endsWith(".githubusercontent.com") || /^github-production-user-asset-[a-z0-9-]+\.s3\.amazonaws\.com$/.test(host);
}

/** Our own downloads: the site and the release assets of repos in the org. */
function isOwnDownload(host, segments) {
  if (host === OWN_DOMAIN || host.endsWith(`.${OWN_DOMAIN}`)) return true;
  return host === "github.com" && segments[0]?.toLowerCase() === OWN_ORG && segments[2] === "releases";
}

/**
 * Every link in `text` that downloads an archive attached to GitHub or a program from anywhere outside the project.
 * @returns {{ url: string, name: string, kind: "archive" | "program" }[]}
 */
export function findRiskyLinks(text) {
  const found = [];
  const seen = new Set();
  for (const match of String(text ?? "").matchAll(URL_RE)) {
    const raw = match[0].replace(/[.,;:!?]+$/, "");
    if (seen.has(raw)) continue;
    let url;
    try {
      url = new URL(raw);
    } catch {
      continue;
    }
    const host = url.hostname.toLowerCase().replace(/^www\./, "");
    const segments = url.pathname.split("/").filter(Boolean).map(safeDecode);
    const name = segments.at(-1) ?? "";
    const ext = extensionOf(name);
    if (isOwnDownload(host, segments)) continue;
    let kind = null;
    if (EXECUTABLES.has(ext)) kind = "program";
    else if (ARCHIVES.has(ext) && isGitHubAttachment(host, segments)) kind = "archive";
    if (!kind) continue;
    seen.add(raw);
    found.push({ url: raw, name, kind });
  }
  return found;
}

/**
 * @param {{ body?: string | null, authorAssociation?: string, userType?: string }} input
 * @returns {{ action: "ok" | "remove", reason: string, links: ReturnType<typeof findRiskyLinks> }}
 */
export function guardVerdict({ body, authorAssociation, userType }) {
  if (userType === "Bot") return { action: "ok", reason: "bot", links: [] };
  if (TRUSTED_ASSOCIATIONS.has(String(authorAssociation ?? "").toUpperCase())) {
    return { action: "ok", reason: "trusted", links: [] };
  }
  const links = findRiskyLinks(body);
  if (links.length === 0) return { action: "ok", reason: "no-files", links };
  return { action: "remove", reason: links.some((l) => l.kind === "program") ? "program" : "archive", links };
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Takes the links out of a body, keeping the rest of what the person wrote. */
export function redactLinks(body, links) {
  let out = String(body ?? "");
  for (const { url } of links) {
    const u = escapeRe(url);
    // [name](url) and ![name](url)
    out = out.replace(new RegExp(`!?\\[([^\\]]*)\\]\\(\\s*<?${u}>?(?:\\s+"[^"]*")?\\s*\\)`, "g"), "$1 (file removed)");
    // <a href="url">name</a>
    out = out.replace(new RegExp(`<a\\s[^>]*href=["']${u}["'][^>]*>([\\s\\S]*?)</a>`, "gi"), "$1 (file removed)");
    // <url> and bare url
    out = out.replace(new RegExp(`<${u}>`, "g"), "(file removed)");
    out = out.replace(new RegExp(u, "g"), "(file removed)");
  }
  return out;
}

// The file name comes from a URL the poster wrote, so only plain characters reach the notice: a decoded newline or
// bracket could otherwise end the code span and post a live link or mention under the bot's name
const plainName = (name) => String(name).replace(/[^\w .+-]/g, "_").replace(/\s+/g, " ").trim().slice(0, 80) || "file";
const codeName = (name) => `\`${plainName(name)}\``;

/** Marks the bot's notice so a burst of spam on one thread gets one notice, not one per comment. */
export const NOTICE_MARKER = "<!-- attachment-guard -->";
const NOTICE_REPEAT_MS = 24 * 60 * 60 * 1000;

/**
 * @param {{ links: ReturnType<typeof findRiskyLinks>, login?: string, where: "comment" | "issue" | "discussion" }} input
 */
export function noticeFor({ links, login, where }) {
  const names = [...new Set(links.map((l) => l.name))].map(codeName).join(", ");
  const who = login ? ` from ${codeName(login)}` : "";
  const what =
    where === "comment"
      ? `A comment${who} was removed automatically because it linked a downloadable file: ${names}.`
      : `A link to a downloadable file (${names}) was taken out of this ${where} automatically.`;
  return [
    NOTICE_MARKER,
    what,
    "",
    "If you got that file in an email notification, don't open it. Nepal Racing runs in the browser and never needs you to download a tool or patch from a comment.",
    "",
    "To share logs, paste them as text or attach a screenshot.",
  ].join("\n");
}

// REST errors carry a status; a GraphQL error for a deleted node says it could not resolve it
/** True when the bot already posted a notice on this issue in the last day. */
async function noticedRecently(github, { owner, repo, issue_number, now }) {
  const since = new Date(now - NOTICE_REPEAT_MS).toISOString();
  const recent = await github.paginate(github.rest.issues.listComments, { owner, repo, issue_number, since, per_page: 100 });
  return recent.some((c) => c.user?.type === "Bot" && String(c.body ?? "").includes(NOTICE_MARKER));
}

const isNotFound = (err) =>
  err?.status !== undefined ? err.status === 404 : /could not resolve to a node/i.test(String(err?.message ?? ""));

/**
 * Entry point for actions/github-script.
 * @param {{ github: any, context: any, core: any }} args
 */
export async function runGuard({ github, context, core, now = Date.now() }) {
  const { eventName, payload } = context;
  const { owner, repo } = context.repo;

  let target;
  if (eventName === "issue_comment") {
    target = { where: "comment", item: payload.comment, kind: "issue_comment" };
  } else if (eventName === "discussion_comment") {
    target = { where: "comment", item: payload.comment, kind: "discussion_comment" };
  } else if (eventName === "issues") {
    target = { where: "issue", item: payload.issue, kind: "issue" };
  } else if (eventName === "discussion") {
    target = { where: "discussion", item: payload.discussion, kind: "discussion" };
  } else {
    core.info(`Nothing to check for ${eventName}`);
    return;
  }
  const { item } = target;
  if (!item) return;

  const verdict = guardVerdict({
    body: item.body,
    authorAssociation: item.author_association,
    userType: item.user?.type,
  });
  const login = item.user?.login;
  core.info(`${target.kind} by ${login}: ${verdict.action} (${verdict.reason}) ${verdict.links.map((l) => l.url).join(" ")}`);
  if (verdict.action !== "remove") return;

  const notice = noticeFor({ links: verdict.links, login, where: target.where });

  if (target.kind === "issue_comment") {
    const issue_number = payload.issue.number;
    try {
      await github.rest.issues.deleteComment({ owner, repo, comment_id: item.id });
    } catch (err) {
      // Already deleted by hand: the email still went out, so the notice still goes up
      if (!isNotFound(err)) throw err;
      core.info(`Comment ${item.id} was already gone`);
    }
    if (await noticedRecently(github, { owner, repo, issue_number, now })) core.info("Notice already posted today");
    else await github.rest.issues.createComment({ owner, repo, issue_number, body: notice });
  } else if (target.kind === "issue") {
    await github.rest.issues.update({ owner, repo, issue_number: item.number, body: redactLinks(item.body, verdict.links) });
    if (await noticedRecently(github, { owner, repo, issue_number: item.number, now })) core.info("Notice already posted today");
    else await github.rest.issues.createComment({ owner, repo, issue_number: item.number, body: notice });
  } else if (target.kind === "discussion_comment") {
    try {
      await github.graphql(`mutation($id: ID!) { deleteDiscussionComment(input: { id: $id }) { clientMutationId } }`, { id: item.node_id });
    } catch (err) {
      if (!isNotFound(err)) throw err;
      core.info(`Discussion comment ${item.node_id} was already gone`);
    }
    await github.graphql(
      `mutation($discussionId: ID!, $body: String!) { addDiscussionComment(input: { discussionId: $discussionId, body: $body }) { clientMutationId } }`,
      { discussionId: payload.discussion.node_id, body: notice },
    );
  } else {
    await github.graphql(
      `mutation($discussionId: ID!, $body: String!) { updateDiscussion(input: { discussionId: $discussionId, body: $body }) { clientMutationId } }`,
      { discussionId: item.node_id, body: redactLinks(item.body, verdict.links) },
    );
    await github.graphql(
      `mutation($discussionId: ID!, $body: String!) { addDiscussionComment(input: { discussionId: $discussionId, body: $body }) { clientMutationId } }`,
      { discussionId: item.node_id, body: notice },
    );
  }
}
