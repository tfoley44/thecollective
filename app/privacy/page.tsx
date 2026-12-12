import type { Metadata } from "next";
import { pageMetadata } from "../../lib/metadata";
import { contactEmail } from "../../lib/content";
import {
  getStudioAIProviderName,
  getStudioCapabilities,
} from "../../lib/studio-server";

export const dynamic = "force-dynamic";
export const metadata: Metadata = pageMetadata(
  "Website Privacy",
  "How The Foley Collective handles inquiries, Idea Studio drafts, optional AI processing, and approved review requests.",
  "/privacy/",
);

export default function PrivacyPage() {
  const capabilities = getStudioCapabilities();
  const managedAI = getStudioAIProviderName() === "manus";
  return (
    <article className="legal-page shell">
      <p className="eyebrow">THE FOLEY COLLECTIVE</p>
      <h1>Website privacy.</h1>
      <p className="legal-date">Last updated: December 10, 2026</p>
      <h2>Idea Studio drafts</h2>
      <p>
        The non-AI guided planner works in your current page. Your answers and
        edits are not automatically saved to our lead database or browser
        persistent storage. You can copy or download a brief without supplying
        an email address. Leaving or reloading the page clears the working
        draft; downloaded files remain on your device.
      </p>
      <h2>Optional AI processing</h2>
      {capabilities.ai ? (
        managedAI ? (
          <p>
            If you explicitly choose AI planning and agree to processing, your
            current planning answers are sent through our server to the
            Manus-managed AI service and its selected model provider to generate
            questions or a brief. Managed service processing is separate from
            this website’s draft storage. We request no stored Chat Completions
            application state, but this is not a zero-retention guarantee;
            provider operational and abuse-monitoring practices may apply. The
            AI has no access to other visitors’ records or our mailbox. Provider
            and retention settings must be reviewed again before production
            release.
          </p>
        ) : (
          <p>
            If you explicitly choose AI planning and agree to processing, the
            planning answers you submit are sent through our server directly to
            OpenAI to generate questions or a brief. We request no stored Chat
            Completions application state. OpenAI may still retain content under
            its abuse-monitoring practices; this is not a zero-retention
            service. Review{" "}
            <a
              href="https://developers.openai.com/api/docs/guides/your-data"
              target="_blank"
              rel="noopener noreferrer"
            >
              OpenAI’s API data controls
            </a>{" "}
            for details. The AI has no access to other visitors’ records or our
            mailbox.
          </p>
        )
      ) : (
        <p>
          AI planning is not enabled on this site. The guided planner does not
          send your answers to an AI provider. If AI is enabled for a later
          release, its provider and processing practices will be explained
          before you choose to use it.
        </p>
      )}
      <p>
        Do not submit passwords, confidential trade secrets, health records,
        financial account details, or unnecessary personal information. A
        planning draft is not a binding quote, professional advice, or a
        guarantee of feasibility or commercial success.
      </p>
      <h2>Approved Studio review requests</h2>
      {capabilities.secureReview ? (
        <p>
          When you explicitly request a Foley review, we save the final brief
          you approve, your name, email, optional company, and review/consent
          details in Supabase. We do not save the full planning conversation.
          Identifying information and confidential brief content are encrypted
          by the application; authorized staff can decrypt them for review.
          Notification emails contain a protected staff link rather than your
          full idea. Receipt is confirmed after the database save; email
          delivery can remain pending.
        </p>
      ) : (
        <p>
          Online Studio brief submission and database saving are not enabled on
          this site. You can copy or download your brief, or open the separate
          contact form for a non-confidential inquiry. Your Studio answers and
          brief are not automatically attached or transferred to that form.
        </p>
      )}
      <h2>Marketing choices</h2>
      <p>
        Creating a brief or requesting a project review does not subscribe you
        to marketing. Any offered email-updates option is separate and
        unchecked. Confirmation is required before a pending opt-in becomes
        active, and withdrawal is honored through suppression. Marketing
        campaigns are not enabled on this site. Existing project inquiries are
        not automatically imported as subscribers.
      </p>
      <h2>Existing contact form</h2>
      <p>
        When you select “Send my inquiry,” the existing contact form sends your
        name, email, optional company, project type, budget range, timing, and
        project description through Resend to The Foley Collective. Your email
        app is not opened. This existing email route does not itself save a
        separate Supabase inquiry record. Messages may remain with our email
        provider and in the company inbox. Provider acceptance is not a
        guarantee of inbox delivery.
      </p>
      <h2>Website operation and request safeguards</h2>
      <p>
        Hosting providers may process IP addresses and request logs to serve and
        protect the website. The existing contact endpoint keeps temporary
        hashed network counters in server memory. When enabled, Studio services
        use shared request counters and keyed network identifiers to limit abuse
        and AI spending. Operational counters must not contain raw planning text
        or contact details. Hashing a network identifier does not make it
        anonymous.
      </p>
      <p>
        The Studio’s local interaction events contain only event names and mode
        labels, not answers or contact information. No external Studio analytics
        collector is installed in this release. Platform or hosting-level
        operational measurement is separate from those local events; provider
        settings and the final notice must be reviewed before production launch.
      </p>
      <h2>Retention and your requests</h2>
      <p>
        Production Studio storage will remain disabled until record-retention,
        deletion, staff access, and backup/key-recovery procedures are approved.
        Please contact us to discuss information you have already provided or
        request access or removal. Deleting an application record does not
        automatically remove copies retained by an email provider, an inbox, or
        backups.
      </p>
      <h2>Contact</h2>
      <p>
        For website privacy questions, write to {contactEmail}, or use the{" "}
        <a href="/contact/">contact form</a>.
      </p>
    </article>
  );
}
