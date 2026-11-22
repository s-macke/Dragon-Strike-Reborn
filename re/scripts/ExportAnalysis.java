// Export function list, XREFs, and decompiled C pseudocode for an analyzed program.
// Usage: analyzeHeadless ... -postScript ExportAnalysis.java <output_dir>

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.*;

import ghidra.app.decompiler.*;
import ghidra.app.script.GhidraScript;
import ghidra.program.model.address.Address;
import ghidra.program.model.listing.*;
import ghidra.program.model.mem.MemoryBlock;
import ghidra.program.model.symbol.*;

public class ExportAnalysis extends GhidraScript {

    @Override
    protected void run() throws Exception {
        String[] args = getScriptArgs();
        File outBase = (args.length > 0) ? new File(args[0]) : new File("re/dumps");
        String progName = currentProgram.getName().replaceAll("[^A-Za-z0-9._-]", "_");
        File outDir = new File(outBase, progName);
        outDir.mkdirs();

        DecompInterface decomp = new DecompInterface();
        DecompileOptions opts = new DecompileOptions();
        decomp.setOptions(opts);
        decomp.openProgram(currentProgram);

        Listing listing = currentProgram.getListing();
        ReferenceManager refMgr = currentProgram.getReferenceManager();

        // 1. Export memory map + segments
        try (PrintWriter mw = new PrintWriter(new OutputStreamWriter(
                new FileOutputStream(new File(outDir, "memory_map.txt")), StandardCharsets.UTF_8))) {
            mw.printf("Program: %s (%s)%n", currentProgram.getName(), currentProgram.getLanguageID());
            mw.printf("Image Base: %s%n%n", currentProgram.getImageBase());
            for (MemoryBlock b : currentProgram.getMemory().getBlocks()) {
                mw.printf("%-16s %s - %s (size 0x%x) r=%b w=%b x=%b%n",
                    b.getName(), b.getStart(), b.getEnd(), b.getSize(),
                    b.isRead(), b.isWrite(), b.isExecute());
            }
        }

        // 2. Export function summary + decompiled C
        List<Function> funcs = new ArrayList<>();
        FunctionIterator fi = listing.getFunctions(true);
        while (fi.hasNext()) {
            funcs.add(fi.next());
        }

        try (PrintWriter fw = new PrintWriter(new OutputStreamWriter(
                    new FileOutputStream(new File(outDir, "functions.txt")), StandardCharsets.UTF_8));
             PrintWriter cw = new PrintWriter(new OutputStreamWriter(
                    new FileOutputStream(new File(outDir, "decompiled.c")), StandardCharsets.UTF_8))) {

            fw.printf("# %s - %d functions%n", currentProgram.getName(), funcs.size());
            cw.printf("/* Decompiled by Ghidra: %s (%d functions) */%n%n",
                currentProgram.getName(), funcs.size());

            int ok = 0;
            for (Function f : funcs) {
                if (monitor.isCancelled()) break;
                Address entry = f.getEntryPoint();
                long size = f.getBody().getNumAddresses();

                // Collect incoming callers
                List<String> callers = new ArrayList<>();
                ReferenceIterator ri = refMgr.getReferencesTo(entry);
                while (ri.hasNext()) {
                    Reference r = ri.next();
                    if (r.getReferenceType().isCall() || r.getReferenceType().isJump()) {
                        Function cf = listing.getFunctionContaining(r.getFromAddress());
                        callers.add(cf != null ? cf.getName() + "@" + r.getFromAddress() : r.getFromAddress().toString());
                    }
                }

                fw.printf("%-12s size=%5d %-28s callers=%d %s%n",
                    entry, size, f.getName(), callers.size(),
                    callers.isEmpty() ? "" : callers.toString());

                cw.printf("/* ============================================================%n");
                cw.printf(" * Function: %s @ %s (size=%d)%n", f.getName(), entry, size);
                if (!callers.isEmpty()) {
                    cw.printf(" * Callers : %s%n", String.join(", ", callers));
                }
                cw.printf(" * ============================================================ */%n");

                DecompileResults res = decomp.decompileFunction(f, 30, monitor);
                if (res != null && res.decompileCompleted() && res.getDecompiledFunction() != null) {
                    cw.println(res.getDecompiledFunction().getC());
                    ok++;
                } else {
                    cw.printf("/* DECOMPILE FAILED: %s */%n%n",
                        res != null ? res.getErrorMessage() : "null result");
                }
            }
            println(String.format("Exported %s: %d/%d functions decompiled -> %s",
                currentProgram.getName(), ok, funcs.size(), outDir.getPath()));
        } finally {
            decomp.dispose();
        }
    }
}
