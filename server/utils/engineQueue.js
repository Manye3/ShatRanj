const { Worker } = require('node:worker_threads');

function engineQueue() {
  let worker, current, timer, closed = false;
  const waiting = [];
  const unavailable = () => Object.assign(Error('Engine busy. Please retry.'), { status: 503 });

  function complete(error, result) {
    clearTimeout(timer);
    if (error) current?.reject(error);
    else current?.resolve(result);
    current = null;
    pump();
  }

  function pump() {
    if (current || closed || !waiting.length) return;
    current = waiting.shift();
    if (performance.now() >= current.deadline) return complete(unavailable());
    if (!worker) {
      const instance = new Worker(require.resolve('./engineWorker'));
      worker = instance;
      instance.on('message', ({ error, result }) => {
        if (worker !== instance) return;
        complete(error ? Object.assign(Error(error), { status: 400 }) : null, result);
      });
      const failed = () => {
        if (worker !== instance) return;
        worker = null;
        complete(unavailable());
      };
      instance.on('error', failed);
      instance.on('exit', failed);
    }
    timer = setTimeout(() => {
      const stale = worker;
      worker = null;
      stale.terminate();
      complete(unavailable());
    }, current.deadline - performance.now());
    // Worker threads share the process's monotonic clock. Count queueing
    // and startup against the request, leaving time to unwind and reply.
    worker.postMessage({ ...current.job, searchUntil: current.deadline - 1000 });
  }

  return {
    run(job) {
      if (closed || waiting.length >= 6) return Promise.reject(unavailable());
      return new Promise((resolve, reject) => {
        waiting.push({ job, resolve, reject, deadline: performance.now() + 8000 });
        pump();
      });
    },
    close() {
      closed = true;
      for (const item of waiting.splice(0)) item.reject(unavailable());
      complete(unavailable());
      return worker?.terminate();
    },
  };
}

module.exports = engineQueue;
