import { getBlockId, getItemId } from "../../utils/mcdata.js";
import { cosineSimilarity } from "../../utils/math.js";
import { actionsList } from './actions.js';
import { queryList } from './queries.js';

let suppressNoDomainWarning = true;

const commandList = queryList.concat(actionsList);
const commandMap = {};
for (let command of commandList) {
    commandMap[command.name] = command;
}

export function getCommand(name) {
    return commandMap[name];
}

export function getAvailableCommandNames() {
    return Object.keys(commandMap);
}

export function blacklistCommands(commands) {
    const unblockable = ['!stop', '!stats', '!inventory', '!goal', '!recovery-stats'];
    for (let command_name of commands) {
        if (unblockable.includes(command_name)){
            console.warn(`Command ${command_name} is unblockable`);
            continue;
        }
        delete commandMap[command_name];
        delete commandList.find(command => command.name === command_name);
    }
}

const commandRegex = /!(\w+)(?:\(((?:-?\d+(?:\.\d+)?|true|false|"[^"]*")(?:\s*,\s*(?:-?\d+(?:\.\d+)?|true|false|"[^"]*"))*)\)|\s+("[^"]*"))?/
const argRegex = /-?\d+(?:\.\d+)?|true|false|"[^"]*"/g;

export function containsCommand(message) {
    const commandMatch = message.match(commandRegex);
    if (commandMatch)
        return "!" + commandMatch[1];
    return null;
}

export function commandExists(commandName) {
    if (!commandName.startsWith("!"))
        commandName = "!" + commandName;
    return commandMap[commandName] !== undefined;
}

/**
 * Converts a string into a boolean.
 * @param {string} input
 * @returns {boolean | null} the boolean or `null` if it could not be parsed.
 * */
function parseBoolean(input) {
    switch(input.toLowerCase()) {
        case 'false': //These are interpreted as flase;
        case 'f':
        case '0':
        case 'off':
            return false;
        case 'true': //These are interpreted as true;
        case 't':
        case '1':
        case 'on':
            return true;
        default:
            return null;
    }
}

/**
 * @param {number} value - the value to check
 * @param {number} lowerBound
 * @param {number} upperBound
 * @param {string} endpointType - The type of the endpoints represented as a two character string. `'[)'` `'()'` 
 */
function checkInInterval(number, lowerBound, upperBound, endpointType) {
    switch (endpointType) {
        case '[)':
            return lowerBound <= number && number < upperBound;
        case '()':
            return lowerBound < number && number < upperBound;
        case '(]':
            return lowerBound < number && number <= upperBound;
        case '[]':
            return lowerBound <= number && number <= upperBound;
        default:
            throw new Error('Unknown endpoint type:', endpointType)
    }
}



// todo: handle arrays?
/**
 * Returns an object containing the command, the command name, and the comand parameters.
 * If parsing unsuccessful, returns an error message as a string.
 * @param {string} message - A message from a player or language model containing a command.
 * @returns {string | Object}
 */
export function parseCommandMessage(message) {
    const commandMatch = message.match(commandRegex);
    if (!commandMatch) return `Command is incorrectly formatted`;

    const commandName = "!"+commandMatch[1];

    let args;
    const rawArgs = commandMatch[2] || commandMatch[3];
    if (rawArgs) args = rawArgs.match(argRegex);
    else args = [];

    const command = getCommand(commandName);
    if(!command) return `${commandName} is not a command.`

    const params = commandParams(command);
    const paramNames = commandParamNames(command);
    
    if (args.length !== params.length)
        return `Command ${command.name} was given ${args.length} args, but requires ${params.length} args.`;

    
    for (let i = 0; i < args.length; i++) {
        const param = params[i];
        //Remove any extra characters
        let arg = args[i].trim();
        // Auto-normalize item names: "diamond pickaxe" → "diamond_pickaxe"
        if (param.type === 'string' && arg.startsWith('"') && arg.endsWith('"')) {
            const inner = arg.slice(1, -1);
            if (inner.includes(' ') && /^[a-z ]+$/i.test(inner)) {
                arg = '"' + inner.replace(/ /g, '_') + '"';
            }
        }
        if ((arg.startsWith('"') && arg.endsWith('"')) || (arg.startsWith("'") && arg.endsWith("'"))) {
            arg = arg.substring(1, arg.length-1);
        }
        
        //Convert to the correct type
        switch(param.type) {
            case 'int':
                arg = Number.parseInt(arg); break;
            case 'float':
                arg = Number.parseFloat(arg); break;
            case 'boolean':
                arg = parseBoolean(arg); break;
            case 'BlockName':
            case 'BlockOrItemName':
            case 'ItemName':
                if (arg.endsWith('plank') || arg.endsWith('seed'))
                    arg += 's'; // add 's' to for common mistakes like "oak_plank" or "wheat_seed"
            case 'string':
                break;
            default:
                throw new Error(`Command '${commandName}' parameter '${paramNames[i]}' has an unknown type: ${param.type}`);
        }
        if(arg === null || Number.isNaN(arg))
            return `Error: Param '${paramNames[i]}' must be of type ${param.type}.`

        if(typeof arg === 'number') { //Check the domain of numbers
            const domain = param.domain;
            if(domain) {
                /**
                 * Javascript has a built in object for sets but not intervals.
                 * Currently the interval (lowerbound,upperbound] is represented as an Array: `[lowerbound, upperbound, '(]']`
                 */
                if (!domain[2]) domain[2] = '[)'; //By default, lower bound is included. Upper is not.

                if(!checkInInterval(arg, ...domain)) {
                    return `Error: Param '${paramNames[i]}' must be an element of ${domain[2][0]}${domain[0]}, ${domain[1]}${domain[2][1]}.`;
                    //Alternatively arg could be set to the nearest value in the domain.
                }
            } else if (!suppressNoDomainWarning) {
                console.warn(`Command '${commandName}' parameter '${paramNames[i]}' has no domain set. Expect any value [-Infinity, Infinity].`)
                suppressNoDomainWarning = true; //Don't spam console. Only give the warning once.
            }
        } else if(param.type === 'BlockName') { //Check that there is a block with this name
            if(getBlockId(arg) == null) return  `Invalid block type: ${arg}.`
        } else if(param.type === 'ItemName') { //Check that there is an item with this name
            if(getItemId(arg) == null) return `Invalid item type: ${arg}.`
        } else if(param.type === 'BlockOrItemName') {
            if(getBlockId(arg) == null && getItemId(arg) == null) return  `Invalid block or item type: ${arg}.`
        }
        args[i] = arg;
    }
    
    return { commandName, args };
}

export function truncCommandMessage(message) {
    const commandMatch = message.match(commandRegex);
    if (commandMatch) {
        return message.substring(0, commandMatch.index + commandMatch[0].length);
    }
    return message;
}

export function isAction(name) {
    return actionsList.find(action => action.name === name) !== undefined;
}

/**
 * @param {Object} command
 * @returns {Object[]} The command's parameters.
 */
function commandParams(command) {
    if (!command.params)
        return [];
    return Object.values(command.params);
}

/**
 * @param {Object} command
 * @returns {string[]} The names of the command's parameters.
 */
function commandParamNames(command) {
    if (!command.params)
        return [];
    return Object.keys(command.params);
}

function numParams(command) {
    return commandParams(command).length;
}

import { getHumanDelay } from '../human_delays.js';

export async function executeCommand(agent, message) {
    let parsed = parseCommandMessage(message);
    if (typeof parsed === 'string')
        return parsed; //The command was incorrectly formatted or an invalid input was given.
    else {
        console.log('parsed command:', parsed);
        const command = getCommand(parsed.commandName);
        let numArgs = 0;
        if (parsed.args) {
            numArgs = parsed.args.length;
        }
        if (numArgs !== numParams(command))
            return `Command ${command.name} was given ${numArgs} args, but requires ${numParams(command)} args.`;
        else {
            const result = await command.perform(agent, ...parsed.args);
            // #8 (2026-04-20): humanized post-command delay for anti-cheat
            // resilience and less-robotic feel. `getHumanDelay` returns 0
            // for instant commands (!stop, !stfu, etc.); mode-triggered
            // reflexes bypass this path entirely and stay millisecond-fast.
            const delay = getHumanDelay(parsed.commandName);
            if (delay > 0) {
                console.log(`[HumanDelay] ${parsed.commandName} waiting ${delay}ms`);
                await new Promise(r => setTimeout(r, delay));
            }
            return result;
        }
    }
}

const typeTranslations = {
    //This was added to keep the prompt the same as before type checks were implemented.
    //If the language model is giving invalid inputs changing this might help.
    'float':             'number',
    'int':               'number',
    'BlockName':         'string',
    'ItemName':          'string',
    'BlockOrItemName':   'string',
    'boolean':           'bool'
};

const COMMAND_DOCS_HEADER = `\n*COMMAND DOCS\n You can use the following commands to perform actions and get information about the world.
    Use the commands with the syntax: !commandName or !commandName("arg1", 1.2, ...) if the command takes arguments.\n
    Do not use codeblocks. Use double quotes for strings. Only use one command in each response, trailing commands and comments will be ignored.\n`;

function formatCommandDoc(command) {
    let doc = command.name + ': ' + command.description + '\n';
    if (command.params) {
        doc += 'Params:\n';
        for (let param in command.params) {
            doc += `${param}: (${typeTranslations[command.params[param].type]??command.params[param].type}) ${command.params[param].description}\n`;
        }
    }
    return doc;
}

export function getCommandDocs(agent) {
    let docs = COMMAND_DOCS_HEADER;
    for (let command of commandList) {
        if (agent.blocked_actions.includes(command.name)) {
            continue;
        }
        docs += formatCommandDoc(command);
    }
    return docs + '*\n';
}

// --- Filtered command docs for token-efficient prompts ---

// Commands that should always be included (core bot functionality)
const ALWAYS_INCLUDE = new Set([
    '!stop', '!stats', '!inventory', '!nearbyBlocks', '!craftable',
    '!newAction', '!goal', '!endGoal', '!entities'
]);

// Cached embeddings for command docs
let _commandEmbeddings = null;
let _commandDocStrings = null;

/**
 * Initialize embeddings for all command docs.
 * Call once after embedding model is ready.
 */
export async function initCommandDocEmbeddings(embeddingModel) {
    if (!embeddingModel || _commandEmbeddings) return;

    _commandEmbeddings = new Map();
    _commandDocStrings = new Map();

    try {
        const promises = commandList.map(async (command) => {
            const docStr = formatCommandDoc(command);
            _commandDocStrings.set(command.name, docStr);
            // Embed the command name + description (not params, to keep it lightweight)
            const embedText = `${command.name}: ${command.description}`;
            const embedding = await embeddingModel.embed(embedText);
            _commandEmbeddings.set(command.name, embedding);
        });
        await Promise.all(promises);
        console.log(`[CommandDocs] Embedded ${_commandEmbeddings.size} command docs`);
    } catch (err) {
        console.warn('[CommandDocs] Embedding failed, will use full docs:', err.message);
        _commandEmbeddings = null;
        _commandDocStrings = null;
    }
}

/**
 * Get filtered command docs — only the most relevant commands for the current context.
 *
 * @param {object} agent - The agent instance
 * @param {string} context - Current message/goal context for relevance matching
 * @param {object} embeddingModel - The embedding model
 * @param {number} selectCount - Number of relevant commands to include (beyond always-include)
 * @param {Array<number>|null} precomputedEmbedding - Optional precomputed query vector to avoid duplicate embed() calls
 * @returns {string} Filtered command docs string
 */
export async function getFilteredCommandDocs(agent, context, embeddingModel, selectCount = 8, precomputedEmbedding = null) {
    // If embeddings aren't ready, fall back to full docs
    if (!_commandEmbeddings || (!precomputedEmbedding && !embeddingModel)) {
        return getCommandDocs(agent);
    }

    try {
        const contextEmbedding = precomputedEmbedding || await embeddingModel.embed(context);

        // Score all commands by similarity to current context
        const scored = [];
        for (const [name, embedding] of _commandEmbeddings) {
            if (agent.blocked_actions.includes(name)) continue;
            if (ALWAYS_INCLUDE.has(name)) continue; // handled separately

            const similarity = cosineSimilarity(contextEmbedding, embedding);

            scored.push({ name, similarity });
        }

        scored.sort((a, b) => b.similarity - a.similarity);
        const selectedNames = new Set(scored.slice(0, selectCount).map(s => s.name));

        // Build filtered docs: always-include + top-K relevant
        let docs = COMMAND_DOCS_HEADER;
        for (const command of commandList) {
            if (agent.blocked_actions.includes(command.name)) continue;
            if (ALWAYS_INCLUDE.has(command.name) || selectedNames.has(command.name)) {
                docs += _commandDocStrings.get(command.name) || formatCommandDoc(command);
            }
        }

        return docs + '*\n';
    } catch (err) {
        console.warn('[CommandDocs] Filtered docs failed, using full docs:', err.message);
        return getCommandDocs(agent);
    }
}
