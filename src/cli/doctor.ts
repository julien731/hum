import { type DoctorEnv, doctorExitCode, formatReport, runDoctor } from "../doctor/doctor.js";
import { realDoctorEnv } from "../doctor/env.js";
import type { Command } from "./io.js";

export function makeDoctorCommand(env: () => DoctorEnv): Command {
  return {
    name: "doctor",
    summary: "Check that Hum, Node.js and the agent tools are installed and up to date",
    async run(_args, io) {
      const checks = await runDoctor(env());
      io.out(formatReport(checks));
      return doctorExitCode(checks);
    },
  };
}

export const doctorCommand = makeDoctorCommand(realDoctorEnv);
