// Vercel entry: serves the API from the same router as the local server. Jobs are executed by a worker you run yourself.
import '../src/env.js';
import { handle } from '../src/server.js';
export default function handler(req, res) { return handle(req, res); }
