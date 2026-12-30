import type { ReactNode } from 'react';
import { focusRing } from '../ui/focus';
import { Page } from '../ui/Page';

const link = `rounded-sm font-medium text-action-dark underline underline-offset-3 ${focusRing}`;

function Out({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={link}>
      {children}
    </a>
  );
}

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={`about-${title}`} className="border-t border-line pt-4">
      <h2 id={`about-${title}`} className="m-0 text-[20px] leading-7 font-semibold">
        {title}
      </h2>
      <div className="mt-2">{children}</div>
    </section>
  );
}

function Items({ children }: { children: ReactNode }) {
  return <ul className="m-0 flex list-none flex-col gap-1 p-0">{children}</ul>;
}

export default function About() {
  return (
    <Page title="About BioChef">
      <div className="flex max-w-[70ch] flex-col gap-6">
        <div className="flex flex-col gap-3 text-soft">
          <p className="m-0">
            BioChef is a browser-based platform designed to democratize access to bioinformatics tools, making genomic data analysis more accessible to researchers without deep computational expertise. By leveraging WebAssembly (WASM), BioChef allows complex C-based genomic tools to run directly in a browser, ensuring data privacy and eliminating the need for installation or command-line expertise.
          </p>
          <p className="m-0">
            The platform aims to bridge the gap between biologists, healthcare professionals, and computational tools, improving the efficiency and autonomy of genomics research workflows.
          </p>
        </div>

        <Part title="Contributors">
          <Items>
            <li>José Luís Oliveira - Project Supervisor</li>
            <li>Jorge Miguel Silva - Project Supervisor</li>
            <li>Joaquim Rosa - Main Developer</li>
            <li>João Andrade - Contributor</li>
            <li>Miguel Reis - Contributor</li>
            <li>João Roldão - Contributor</li>
          </Items>
        </Part>

        <Part title="Credits">
          <Items>
            <li>
              GTO Toolkit: <Out href="https://github.com/ieeta-pt/gto">Github</Out>
            </li>
          </Items>
        </Part>

        <Part title="License & Resources">
          <p className="m-0 mb-2">
            BioChef is released under the <strong className="font-semibold">Apache License 2.0</strong>.
          </p>
          <Items>
            <li>
              GitHub Repository: <Out href="https://github.com/ieeta-pt/Biochef">Biochef Github</Out>
            </li>
            <li>
              Scientific Paper: <Out href="https://doi.org/10.1186/s12859-026-06431-1">Paper</Out>
            </li>
          </Items>
        </Part>

        <div className="border-t border-line pt-4">
          {/* The logos are white, so they sit on the green of the app. */}
          <div className="inline-flex items-center gap-6 rounded-lg bg-brand px-6 py-4">
            <a href="https://www.ieeta.pt/" target="_blank" rel="noopener noreferrer" className={`rounded-sm ${focusRing}`}>
              <img src="img/logo-ieeta.webp" alt="IEETA" className="block h-[38px]" />
            </a>
            <a href="https://www.ua.pt/" target="_blank" rel="noopener noreferrer" className={`rounded-sm ${focusRing}`}>
              <img src="img/logo-ua.webp" alt="Universidade de Aveiro" className="block h-[38px]" />
            </a>
          </div>
        </div>

        <Part title="Version History">
          {/* The newest first. Each number is written next to its text, and a test keeps the first one the same as the package's. */}
          <dl className="m-0 flex flex-col gap-2">
            <div>
              <dt>v2.0.0</dt>
              <dd className="m-0 text-soft">
                Introduced a new builder with templates, undo and results as tables and charts, and made the editor work on a phone. Added studies, to run a workflow with other researchers in the nodes that hold the data, on servers set up for them. Removed the interactive tours.
              </dd>
            </div>
            <div>
              <dt>v1.1.0</dt>
              <dd className="m-0 text-soft">
                Introduced an 'About' page and implemented interactive tours for the Tools and Workflows pages.
              </dd>
            </div>
            <div>
              <dt>v1.0.0</dt>
              <dd className="m-0 text-soft">Initial release of BioChef</dd>
            </div>
          </dl>
        </Part>
      </div>
    </Page>
  );
}
