// The installed witness is a single test; a skip, unexpected result or retry is never evidence.
export default class InstalledEditorReporter {
  count = 0;
  failed = false;
  onTestEnd(test, result) {
    this.count++;
    if (result.status !== 'passed' || result.retry !== 0 || test.expectedStatus !== 'passed') this.failed = true;
  }
  onEnd() { if (this.count !== 1 || this.failed) return { status: 'failed' }; }
}
