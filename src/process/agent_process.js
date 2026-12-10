import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import { logoutAgent } from '../mindcraft/mindserver.js';

const init_agent_path = fileURLToPath(new URL('./init_agent.js', import.meta.url));

export class AgentProcess {
    constructor(name, port) {
        this.name = name;
        this.port = port;
        this._stopping = false;
    }

    start(load_memory=false, init_message=null, count_id=0) {
        this.count_id = count_id;
        this.running = true;
        this._stopping = false;

        let args = [init_agent_path, this.name];
        args.push('-n', this.name);
        args.push('-c', count_id);
        if (load_memory)
            args.push('-l', load_memory);
        if (init_message)
            args.push('-m', init_message);
        args.push('-p', this.port);

        // When launched inside a packaged Electron desktop app, process.execPath
        // points to the Electron binary. Setting ELECTRON_RUN_AS_NODE=1 ensures
        // the child worker runs as a headless Node process instead of spawning
        // a second GUI window, while preserving MINDCRAFT_DATA_DIR & env vars.
        const childEnv = process.versions?.electron
            ? { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
            : { ...process.env };

        const agentProcess = spawn(process.execPath, args, {
            stdio: 'inherit',
            stderr: 'inherit',
            env: childEnv,
        });
        
        let last_restart = Date.now();
        agentProcess.on('exit', (code, signal) => {
            console.log(`Agent process exited with code ${code} and signal ${signal}`);
            this.running = false;
            logoutAgent(this.name);

            if (this._stopping) {
                return;
            }
            
            if (code > 1) {
                console.log(`Ending task`);
                process.exit(code);
            }

            if (code !== 0 && signal !== 'SIGINT' && signal !== 'SIGTERM') {
                // agent must run for at least 10 seconds before restarting
                if (Date.now() - last_restart < 10000) {
                    console.error(`Agent process exited too quickly and will not be restarted.`);
                    return;
                }
                console.log('Restarting agent...');
                this.start(true, 'Agent process restarted.', count_id, this.port);
                last_restart = Date.now();
            }
        });
    
        agentProcess.on('error', (err) => {
            console.error('Agent process error:', err);
        });

        this.process = agentProcess;
    }

    stop() {
        this._stopping = true;
        if (!this.running || !this.process) return;
        try {
            this.process.kill('SIGINT');
        } catch {
            // process may already have exited
        }
    }

    stopAndWait(timeoutMs = 5000) {
        this._stopping = true;
        if (!this.running || !this.process || this.process.exitCode !== null || this.process.signalCode !== null) {
            this.running = false;
            return Promise.resolve();
        }
        return new Promise((resolve) => {
            let settled = false;
            const done = () => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                this.running = false;
                resolve();
            };

            const timer = setTimeout(() => {
                if (!settled && this.process && !this.process.killed) {
                    console.warn(`[AgentProcess] ${this.name} did not exit within ${timeoutMs}ms — sending SIGKILL`);
                    try { this.process.kill('SIGKILL'); } catch { /* ignore */ }
                }
                done();
            }, timeoutMs);
            if (typeof timer.unref === 'function') timer.unref();

            this.process.once('exit', done);
            this.stop();
        });
    }

    forceRestart() {
        if (this.running && this.process && !this.process.killed) {
            console.log(`Agent process for ${this.name} is still running. Attempting to force restart.`);
            
            const restartTimeout = setTimeout(() => {
                console.warn(`Agent ${this.name} did not stop in time. It might be stuck.`);
            }, 5000); // 5 seconds to exit

            this.process.once('exit', () => {
                 clearTimeout(restartTimeout);
                 console.log(`Stopped hanging agent ${this.name}. Now restarting.`);
                 this.start(true, 'Agent process restarted.', this.count_id);
            });
            this.stop(); // sends SIGINT
        } else {
             this.start(true, 'Agent process restarted.', this.count_id);
        }
    }
}