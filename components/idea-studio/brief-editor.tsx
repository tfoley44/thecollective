"use client";

import { useState } from "react";
import { Copy, Download, FileText } from "lucide-react";
import { briefToMarkdown, type BriefSource } from "../../lib/idea-studio";
import { draftToBrief, type BriefDraft } from "./draft";
import styles from "./idea-studio.module.css";

const groups: {
  title: string;
  explanation: string;
  fields: { key: keyof BriefDraft; label: string; list?: boolean }[];
}[] = [
  {
    title: "Your stated context",
    explanation:
      "A working summary of what you shared, not independently verified facts. Check that these sections reflect your intentions.",
    fields: [
      { key: "summary", label: "Idea / existing app summary" },
      { key: "audience", label: "Intended users" },
      { key: "problem", label: "Problem to solve" },
      { key: "userJourney", label: "Main user journey" },
    ],
  },
  {
    title: "Proposed scope — recommendations, not commitments",
    explanation:
      "A starting point for discussion. Features and delivery feasibility still need human validation.",
    fields: [
      { key: "firstRelease", label: "First-release priorities", list: true },
      { key: "later", label: "Defer for later", list: true },
    ],
  },
  {
    title: "What still needs checking",
    explanation:
      "Assumptions are not evidence. Keep unknowns visible instead of treating them as resolved.",
    fields: [
      { key: "assumptions", label: "Assumptions", list: true },
      { key: "questions", label: "Open questions", list: true },
      {
        key: "risks",
        label: "Privacy, integration & feasibility risks",
        list: true,
      },
    ],
  },
  {
    title: "A sensible next step",
    explanation:
      "Suggested validation and a human discovery agenda, not a booking or delivery promise.",
    fields: [
      { key: "nextSteps", label: "Next validation steps", list: true },
      { key: "discoveryAgenda", label: "Human discovery agenda", list: true },
    ],
  },
];

export function BriefEditor({
  draft,
  source,
  disabled,
  onChange,
}: {
  draft: BriefDraft;
  source: BriefSource;
  disabled: boolean;
  onChange: (draft: BriefDraft) => void;
}) {
  const [exportStatus, setExportStatus] = useState("");
  const [showCopyText, setShowCopyText] = useState(false);
  const markdown = briefToMarkdown(draftToBrief(draft), source);

  async function copy() {
    try {
      await navigator.clipboard.writeText(markdown);
      setExportStatus("Your current edited brief has been copied as Markdown.");
      setShowCopyText(false);
    } catch {
      setShowCopyText(true);
      setExportStatus(
        "Clipboard access is unavailable. Select the Markdown below and copy it manually, or download it.",
      );
    }
  }

  function download() {
    const url = URL.createObjectURL(
      new Blob([markdown], { type: "text/markdown;charset=utf-8" }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = "foley-app-planning-brief.md";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setExportStatus("Your current edited Markdown brief is ready to download.");
  }

  function update(key: keyof BriefDraft, value: string) {
    onChange({ ...draft, [key]: value });
    setExportStatus("");
  }

  return (
    <div className={styles.editor}>
      <div className={styles.briefToolbar}>
        <span className={styles.badge}>
          <FileText size={14} aria-hidden="true" />
          {source === "ai" ? "AI-assisted draft" : "Non-AI guided template"}
        </span>
        <div className={styles.actions}>
          <button
            className={styles.secondaryButton}
            type="button"
            onClick={copy}
          >
            <Copy size={16} aria-hidden="true" /> Copy Markdown
          </button>
          <button
            className={styles.primaryButton}
            type="button"
            onClick={download}
          >
            <Download size={16} aria-hidden="true" /> Download .md
          </button>
        </div>
      </div>
      <p className={styles.help}>
        Yours to edit and take away. No email address is needed. Copy and
        download always include your current edits.
      </p>
      <p className={styles.liveMessage} role="status" aria-live="polite">
        {exportStatus}
      </p>
      {showCopyText && (
        <div className={styles.field}>
          <label htmlFor="studio-copy-markdown">
            Markdown for manual copying
          </label>
          <textarea
            id="studio-copy-markdown"
            value={markdown}
            readOnly
            rows={10}
            onFocus={(event) => event.currentTarget.select()}
          />
        </div>
      )}
      <div className={styles.warning}>
        <strong>A planning draft, not a binding quote.</strong> This is not a
        feasibility assurance, legal clearance, proof of demand or
        profitability, or a guarantee of cost or delivery. Human discovery comes
        next.
        {source === "manual" && (
          <>
            {" "}
            This local template organizes your answers; it is not AI analysis.
          </>
        )}
      </div>
      <fieldset className={styles.cleanFieldset} disabled={disabled}>
        <legend className={styles.srOnly}>Edit your planning brief</legend>
        <div className={styles.field}>
          <label htmlFor="studio-brief-title">Brief title</label>
          <input
            id="studio-brief-title"
            value={draft.title}
            maxLength={160}
            onChange={(event) => update("title", event.target.value)}
          />
        </div>
        {groups.map((group, index) => (
          <section
            className={styles.briefGroup}
            key={group.title}
            aria-labelledby={`brief-group-${index}`}
          >
            <div className={styles.groupHeading}>
              <span aria-hidden="true">0{index + 1}</span>
              <h3 id={`brief-group-${index}`}>{group.title}</h3>
            </div>
            <p className={styles.help}>{group.explanation}</p>
            <div className={styles.fieldGrid}>
              {group.fields.map(({ key, label, list }) => (
                <div className={styles.field} key={key}>
                  <label htmlFor={`studio-brief-${key}`}>{label}</label>
                  <textarea
                    id={`studio-brief-${key}`}
                    value={draft[key]}
                    maxLength={list ? 10009 : 1000}
                    rows={list ? 4 : 3}
                    onChange={(event) => update(key, event.target.value)}
                    aria-describedby={`studio-brief-${key}-help`}
                  />
                  <p
                    className={styles.fieldHelp}
                    id={`studio-brief-${key}-help`}
                  >
                    {list
                      ? "One item per line. For review: up to 10 items, 1,000 characters per item."
                      : "Up to 1,000 characters. Keep this in your own words."}
                  </p>
                </div>
              ))}
            </div>
          </section>
        ))}
      </fieldset>
      <div className={styles.exportFooter}>
        <p>
          Keep a local copy before you leave; refreshing clears this workspace.
        </p>
        <button
          className={styles.secondaryButton}
          type="button"
          onClick={download}
        >
          <Download size={16} aria-hidden="true" /> Download current brief
        </button>
      </div>
    </div>
  );
}
