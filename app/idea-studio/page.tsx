import type { Metadata } from "next";
import { IdeaStudio } from "../../components/idea-studio/idea-studio";
import styles from "../../components/idea-studio/idea-studio.module.css";
import { pageMetadata } from "../../lib/metadata";
import { getStudioCapabilities } from "../../lib/studio-server";

export const dynamic = "force-dynamic";

export const metadata: Metadata = pageMetadata(
  "App Idea Studio — Shape Your First Release",
  "Shape a new app idea, refine an AI-generated plan, or improve an existing app. Create an editable planning brief before sharing an email address.",
  "/idea-studio/",
);

export default async function IdeaStudioPage() {
  const capabilities = await getStudioCapabilities();

  return (
    <div className={styles.studioPage}>
      <header className={styles.pageIntro}>
        <div>
          <p className={styles.kicker}>
            <span className={styles.goldDot} /> THE FOLEY COLLECTIVE · APP IDEA
            STUDIO
          </p>
          <h1>
            Good ideas deserve
            <br />
            <em>a clear direction.</em>
          </h1>
          <p className={styles.pageDescription}>
            A focused workspace to turn what you’re thinking into a useful
            first-release brief. Start with an idea, a pasted plan, or an app
            that could work better. No email address needed to get your draft.
          </p>
        </div>
        <div className={styles.introNote}>
          <p className={styles.kicker}>LESS GUESSWORK. MORE CLARITY.</p>
          <p>
            Define the problem.
            <br />
            Focus the first release.
            <br />
            Take a considered next step.
          </p>
          <span>
            {capabilities.ai
              ? "Choose AI assistance with explicit consent, or use the non-AI guided route entirely locally."
              : "Use non-AI guided planning, edit your brief, and copy or download it. No account or email address required."}
          </span>
        </div>
      </header>
      <IdeaStudio capabilities={capabilities} />
      <noscript>
        <p className={styles.noScript}>
          This interactive workspace needs JavaScript to keep your planning
          draft in page memory. You can still{" "}
          <a href="/contact/">contact The Foley Collective</a> or{" "}
          <a href="/#services">explore our app-development services</a> without
          using the Studio.
        </p>
      </noscript>
      <div className={styles.pageFooter}>
        <p>Thoughtful apps. Meaningful possibilities.</p>
        <a href="/privacy/">How we handle your information</a>
      </div>
    </div>
  );
}
