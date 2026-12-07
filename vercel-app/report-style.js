// Presentation only: tag the lines of the experimental hold report so they can be laid out readably.
// No text, value or order is changed.
const report = document.getElementById("frontLeverReport");
if (report) {
  const tag = () => {
    for (const line of report.querySelectorAll("p")) {
      const text = line.textContent;
      line.classList.toggle("report-measure", /·\s*-?\d+°$/.test(text));
      line.classList.toggle("report-hold", text.startsWith("חלון החזקה"));
    }
  };
  new MutationObserver(tag).observe(report, { childList: true, subtree: true });
  tag();
}
