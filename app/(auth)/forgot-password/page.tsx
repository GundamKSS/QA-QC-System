import type { Metadata } from "next";
import { ForgotPasswordForm } from "@/components/dom/ForgotPasswordForm";
import { Wordmark } from "@/components/dom/Wordmark";
import { forgotPasswordCopy as copy, loginCopy } from "@/lib/config/experience";

export const metadata: Metadata = { title: copy.pageTitle };

export default function ForgotPasswordPage() {
  return (
    <div className="flex min-h-dvh flex-col phone-landscape:grid phone-landscape:grid-cols-[minmax(0,1fr)_minmax(0,26rem)] phone-landscape:gap-6 phone-landscape:px-safe lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(380px,440px)] lg:gap-16 lg:px-14 xl:px-24">
      <header className="flex h-[24svh] min-h-24 flex-col justify-between px-safe pt-[max(1.25rem,env(safe-area-inset-top))] short-portrait:h-[16svh] phone-landscape:h-auto phone-landscape:px-0 phone-landscape:py-5 sm:[--gutter:2rem] lg:h-auto lg:min-h-dvh lg:px-0 lg:py-10">
        <Wordmark />
        <p lang="en" className="hidden font-mono text-[11px] tracking-[0.14em] text-ti-500 uppercase lg:block">
          {loginCopy.footer}
        </p>
      </header>

      <main className="flex flex-1 flex-col justify-end phone-landscape:justify-center phone-landscape:py-4 lg:justify-center lg:py-10">
        <section
          data-stage-block
          aria-labelledby="forgot-title"
          className="ti-hairline rounded-t-surface border border-b-0 border-carbon-600 bg-carbon-800/85 px-safe pb-[max(1.75rem,env(safe-area-inset-bottom))] pt-8 sm:[--gutter:2rem] md:mx-auto md:w-full md:max-w-[480px] phone-landscape:rounded-surface phone-landscape:border-b phone-landscape:px-6 phone-landscape:pb-6 phone-landscape:pt-6 lg:mx-0 lg:max-w-none lg:rounded-surface lg:border-b lg:px-10 lg:pb-10 lg:pt-10 motion-safe:animate-rise"
        >
          <p lang="en" className="font-mono text-[11px] tracking-[0.14em] text-ti-400 uppercase">
            {copy.eyebrow}
          </p>

          <ForgotPasswordForm />

          <p className="mt-6 text-xs leading-relaxed text-ti-500">{copy.fieldPinNote}</p>
          <p lang="en" className="mt-6 font-mono text-[11px] tracking-[0.14em] text-ti-500 uppercase lg:hidden">
            {loginCopy.footer}
          </p>
        </section>
      </main>
    </div>
  );
}
