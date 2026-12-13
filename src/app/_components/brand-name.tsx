/**
 * Brand name with its English romanization. The English part is a reading
 * aid only, so screen readers skip it. Each part stays on one line; on
 * narrow screens the English drops to the next line and the dot is hidden.
 */
export function BrandName() {
  return <>
    <span className="brand-zh">好在有食光</span>{" "}
    <span className="brand-en" aria-hidden="true"><span className="brand-sep">· </span>HAOZAIYOU SHIGUANG</span>
  </>;
}
