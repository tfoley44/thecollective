import Link from "next/link";
import { ArrowUpRight, Check, FileText } from "lucide-react";
import styles from "./studio-intro.module.css";

export function StudioIntro() {
  return (
    <section
      className={`${styles.section} shell`}
      aria-labelledby="studio-intro-title"
    >
      <div className={styles.copy}>
        <p className="eyebrow">FOLEY APP IDEA STUDIO</p>
        <h2 id="studio-intro-title">
          A clearer idea.
          <br />
          <span className="serif-word">A better first step.</span>
        </h2>
        <p>
          Bring a what-if, a plan from your favorite AI assistant, or an app
          that needs a better next chapter. Shape the problem, focus the first
          release, and leave with a brief you can use.
        </p>
        <Link href="/idea-studio/" className="button button-primary">
          Shape your app idea <ArrowUpRight size={17} />
        </Link>
        <small>
          No email needed to create, edit, or download your brief. Prefer a
          conversation? <Link href="/contact/">Talk to the collective.</Link>
        </small>
      </div>
      <div
        className={styles.preview}
        aria-label="What your planning brief includes"
      >
        <div className={styles.label}>
          <FileText size={17} /> YOUR FIRST-RELEASE BRIEF
        </div>
        <h3>
          Less guesswork.
          <br />
          More direction.
        </h3>
        <ul>
          <li>
            <Check size={17} /> The problem and the people it serves
          </li>
          <li>
            <Check size={17} /> What to build first—and what can wait
          </li>
          <li>
            <Check size={17} /> Assumptions and risks to explore
          </li>
          <li>
            <Check size={17} /> A practical next validation step
          </li>
        </ul>
        <div className={styles.note}>
          A planning draft, not a quote or promise. Human judgment remains part
          of the process.
        </div>
      </div>
    </section>
  );
}
