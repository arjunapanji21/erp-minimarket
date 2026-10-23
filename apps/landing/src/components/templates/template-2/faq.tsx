"use client"

import { useId, useState } from "react"
import { ChevronDown } from "lucide-react"
import { faqs } from "@/lib/landing-content"
import { Reveal } from "./reveal"

export function Template2Faq() {
  const [openFaq, setOpenFaq] = useState<number | null>(0)
  const faqBaseId = useId()

  return (
    <section id="faqs" className="relative bg-black px-3 pt-20 pb-12 md:px-0 md:pb-0">
      <div className="mx-auto grid max-w-[1600px] gap-12 px-0 md:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)] md:px-20 lg:px-8 xl:px-24">
        <Reveal>
          <h2 className="font-[family-name:var(--font-t2-display)] text-5xl font-bold tracking-tighter text-white uppercase md:text-6xl">
            Our FAQs
          </h2>
          <p className="mt-3 font-[family-name:var(--font-t2-body)] text-lg text-white/70 md:text-xl">
            The most common questions about getting started with the kit.
          </p>
        </Reveal>

        <div className="divide-y divide-white/10 border-y border-white/10">
          {faqs.map((faq, index) => {
            const open = openFaq === index
            const panelId = `${faqBaseId}-panel-${index}`
            const buttonId = `${faqBaseId}-button-${index}`
            return (
              <Reveal key={faq.question}>
                <button
                  type="button"
                  id={buttonId}
                  aria-expanded={open}
                  aria-controls={panelId}
                  onClick={() => setOpenFaq(open ? null : index)}
                  className="flex w-full flex-1 items-center justify-between gap-5 py-3 text-start font-[family-name:var(--font-t2-display)] text-2xl font-medium text-white md:text-3xl"
                >
                  <span>{faq.question}</span>
                  <ChevronDown
                    className={`size-6 shrink-0 text-white/55 transition-transform ${
                      open ? "rotate-180" : ""
                    }`}
                    aria-hidden
                  />
                </button>
                <div
                  className={`grid transition-[grid-template-rows] duration-300 ease-out motion-reduce:transition-none ${
                    open ? "grid-rows-[1fr]" : "grid-rows-[0fr]"
                  }`}
                >
                  <div className="overflow-hidden">
                    <div
                      id={panelId}
                      role="region"
                      aria-labelledby={buttonId}
                      aria-hidden={!open}
                      className="pb-5 font-[family-name:var(--font-t2-body)] text-lg text-white/70 transition-colors md:text-xl"
                    >
                      {faq.answer}
                    </div>
                  </div>
                </div>
              </Reveal>
            )
          })}
        </div>
      </div>
    </section>
  )
}
