import { Vec3 } from 'vec3';
import fs from 'fs';
import path from 'path';
import { resolveBotDir } from '../../utils/paths.js';

export class VisionInterpreter {
    constructor(agent, allow_vision, options = {}) {
        this.agent = agent;
        this.allow_vision = Boolean(allow_vision);
        this.fp = resolveBotDir(agent.name, 'screenshots');
        this._cameraLoader = options.cameraLoader || (() => import('./camera.js'));
        this.camera = null;
        this._cameraPromise = null;
        this._cameraError = null;

        if (this.allow_vision) {
            // Kick off lazy load in background so allow_vision=false never touches
            // optional native addons (canvas / node-canvas-webgl / gl).
            this._ensureCamera().catch(() => {});
        }
    }

    async _ensureCamera() {
        if (this.camera) return this.camera;
        if (this._cameraError) return null;
        if (!this._cameraPromise) {
            this._cameraPromise = (async () => {
                try {
                    const mod = await this._cameraLoader();
                    const CameraCtor = mod?.Camera || mod?.default;
                    if (typeof CameraCtor !== 'function') {
                        throw new Error('Camera export missing from vision/camera.js');
                    }
                    this.camera = new CameraCtor(this.agent.bot, this.fp);
                    return this.camera;
                } catch (err) {
                    this._cameraError = err?.message || String(err);
                    console.warn(`[Vision] Optional native vision dependencies unavailable (${this._cameraError}) — disabling camera capture.`);
                    return null;
                }
            })();
        }
        return this._cameraPromise;
    }

    async lookAtPlayer(player_name, direction) {
        if (!this.allow_vision || !this.agent.prompter.vision_model.sendVisionRequest) {
            return "Vision is disabled. Use other methods to describe the environment.";
        }
        const camera = await this._ensureCamera();
        if (!camera) {
            return `Vision camera is unavailable on this installation (${this._cameraError || 'optional native renderer not installed'}). Use other methods to describe the environment.`;
        }
        let result = "";
        const bot = this.agent.bot;
        const player = bot.players[player_name]?.entity;
        if (!player) {
            return `Could not find player ${player_name}`;
        }

        let filename;
        if (direction === 'with') {
            await bot.look(player.yaw, player.pitch);
            result = `Looking in the same direction as ${player_name}\n`;
            filename = await camera.capture();
        } else {
            await bot.lookAt(new Vec3(player.position.x, player.position.y + player.height, player.position.z));
            result = `Looking at player ${player_name}\n`;
            filename = await camera.capture();

        }

        return result + `Image analysis: "${await this.analyzeImage(filename)}"`;
    }

    async lookAtPosition(x, y, z) {
        if (!this.allow_vision || !this.agent.prompter.vision_model.sendVisionRequest) {
            return "Vision is disabled. Use other methods to describe the environment.";
        }
        const camera = await this._ensureCamera();
        if (!camera) {
            return `Vision camera is unavailable on this installation (${this._cameraError || 'optional native renderer not installed'}). Use other methods to describe the environment.`;
        }
        let result = "";
        const bot = this.agent.bot;
        await bot.lookAt(new Vec3(x, y + 2, z));
        result = `Looking at coordinate ${x}, ${y}, ${z}\n`;

        let filename = await camera.capture();

        return result + `Image analysis: "${await this.analyzeImage(filename)}"`;
    }

    getCenterBlockInfo() {
        const bot = this.agent.bot;
        const maxDistance = 128; // Maximum distance to check for blocks
        const targetBlock = bot.blockAtCursor(maxDistance);
        
        if (targetBlock) {
            return `Block at center view: ${targetBlock.name} at (${targetBlock.position.x}, ${targetBlock.position.y}, ${targetBlock.position.z})`;
        } else {
            return "No block in center view";
        }
    }

    async analyzeImage(filename) {
        try {
            const imageBuffer = fs.readFileSync(path.join(this.fp, `${filename}.jpg`));
            const messages = this.agent.history.getHistory();

            const blockInfo = this.getCenterBlockInfo();
            const result = await this.agent.prompter.promptVision(messages, imageBuffer);
            return result + `\n${blockInfo}`;

        } catch (error) {
            console.warn('Error reading image:', error);
            return `Error reading image: ${error.message}`;
        }
    }
}