export const title = 'QJ-4 installed editor checkpoint';

// Only an ordinary first-attempt pass of exactly this case can produce a receipt.
export default class InstalledEditorReporter {
  cases = [];
  ends = [];
  failed = false;
  onBegin(config, suite) {
    this.cases = suite.allTests();
    this.failed ||= config.workers !== 1 || this.cases.length !== 1;
  }
  onError() { this.failed = true; }
  onTestEnd(test, result) { this.ends.push({ test, result }); }
  onEnd(run) {
    const [test] = this.cases;
    const [end] = this.ends;
    if (this.failed || run.status !== 'passed' || this.ends.length !== 1 || !test
        || test.title !== title || end.test !== test || test.expectedStatus !== 'passed'
        || test.retries !== 0 || test.results.length !== 1 || test.results[0] !== end.result
        || end.result.status !== 'passed' || end.result.retry !== 0 || end.result.errors.length
        || test.outcome() !== 'expected'
        || test.annotations.some(a => ['skip', 'fixme', 'fail'].includes(a.type))) {
      return { status: 'failed' };
    }
    return { status: 'passed' };
  }
}
