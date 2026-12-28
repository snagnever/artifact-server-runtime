import {ArrowLeft01Icon, ArrowRight01Icon} from "@hugeicons/core-free-icons";
import {HugeiconsIcon} from "@hugeicons/react";
import {type ReactNode, useCallback, useEffect, useState} from "react";

import {ErrorPanel, PageHeader} from "@/components/product";
import {ButtonLink} from "@/components/ui/button";
import {formatNumber, t} from "@/language/language";
import {Text} from "@/language/text";

import {
  loadOpenSourceLicenses,
  type OpenSourceLicenses,
  type OpenSourcePackage,
} from "./open-source-licenses.ts";

const originalProject = "https://github.com/plannotator/artifact-server";

function isFont({name}: OpenSourcePackage): boolean {
  return name.startsWith("@fontsource");
}

/**
 * The original project, and each package that a browser receives with this
 * interface. The build writes the list, so it agrees with the installed version.
 */
export function LicensesScreen() {
  const [licenses, setLicenses] = useState<OpenSourceLicenses | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const load = useCallback(async (): Promise<void> => {
    setError(null);
    try {
      setLicenses(await loadOpenSourceLicenses());
    } catch (caught) {
      setError(caught instanceof Error ? caught : new Error(String(caught)));
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  return (
    <div className="as-help">
      <PageHeader
        actions={(
          <ButtonLink href="/review/settings/help" size="sm" variant="outline">
            <HugeiconsIcon data-icon="inline-start" icon={ArrowLeft01Icon} strokeWidth={1.8} />
            {t("Help")}
          </ButtonLink>
        )}
        title={t("Open source licenses")}
      />
      <section aria-labelledby="original-project" className="as-licenses">
        <h2 id="original-project">{t("Original project")}</h2>
        <p>
          <Text
            message="Artifact Lib is based on {project}, © 2026 backnotprop, available under the MIT License or the Apache License 2.0."
            values={{
              project: <a href={originalProject} rel="noreferrer" target="_blank">Artifact Server</a>,
            }}
          />
        </p>
        {licenses === null ? null : (
          <LicenseText license="MIT OR Apache-2.0" name="Artifact Server" text={licenses.original} />
        )}
      </section>
      {error === null ? null : <ErrorPanel error={error} onRetry={() => void load()} />}
      {error === null && licenses === null ? <p role="status">{t("Loading the licenses…")}</p> : null}
      {licenses === null ? null : (
        <>
          <LicenseList
            id="libraries"
            packages={licenses.packages.filter((item) => !isFont(item))}
            title={t("Libraries")}
          />
          <LicenseList id="fonts" packages={licenses.packages.filter(isFont)} title={t("Fonts")} />
          <p className="as-licenses">
            <a href="/licenses.txt" rel="noreferrer" target="_blank">{t("Open all the licenses as one text")}</a>
          </p>
        </>
      )}
    </div>
  );
}

function LicenseList({id, packages, title}: {
  readonly id: string;
  readonly packages: OpenSourceLicenses["packages"];
  readonly title: string;
}): ReactNode {
  return (
    <section aria-labelledby={id} className="as-licenses">
      <h2 id={id}>{title} <span>{formatNumber(packages.length)}</span></h2>
      <ul>
        {packages.map(({license, name, text, version}) => (
          <li key={`${name}@${version}`}>
            <LicenseText license={license} name={name} text={text} version={version} />
          </li>
        ))}
      </ul>
    </section>
  );
}

/** One name with its license. A native control, so a search in the page finds the text. */
function LicenseText({license, name, text, version}: {
  readonly license: string;
  readonly name: string;
  readonly text: string;
  readonly version?: string;
}): ReactNode {
  return (
    <details>
      <summary>
        <HugeiconsIcon aria-hidden="true" icon={ArrowRight01Icon} size={16} />
        <span className="as-licenses__name">{name} {version === undefined ? null : <small>{version}</small>}</span>
        <span>{license}</span>
      </summary>
      <pre lang="en">{text}</pre>
    </details>
  );
}
