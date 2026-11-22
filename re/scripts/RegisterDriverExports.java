// Register Westwood driver jump-table exports at CS:0x0003 for VGA.EXE, MATH.EXE, SOUND.EXE.
// Auto-detects driver export count and DS table base from currentProgram.getName().

import ghidra.app.script.GhidraScript;
import ghidra.program.model.address.Address;
import ghidra.program.model.listing.Function;
import ghidra.program.model.mem.Memory;
import ghidra.program.model.symbol.SourceType;

public class RegisterDriverExports extends GhidraScript {

    @Override
    protected void run() throws Exception {
        String prog = currentProgram.getName().toUpperCase();
        int count;
        String prefix;
        int dsBase;

        if (prog.equals("VGA.EXE")) {
            count = 40;
            prefix = "vga";
            dsBase = 0x00;
        } else if (prog.equals("MATH.EXE")) {
            count = 19;
            prefix = "math";
            dsBase = 0xA0;
        } else if (prog.equals("SOUND.EXE")) {
            count = 8;
            prefix = "snd";
            dsBase = 0xEC;
        } else {
            println("Skipping non-driver program: " + prog);
            return;
        }

        Memory mem = currentProgram.getMemory();
        Address base = currentProgram.getMinAddress();
        println(String.format("Registering %d exports for %s (base=%s)", count, prog, base));

        int created = 0;
        for (int i = 0; i < count; i++) {
            Address ptrAddr = base.add(3 + i * 2);
            int targetOff = mem.getShort(ptrAddr) & 0xFFFF;
            Address target = base.add(targetOff);
            int dsOff = dsBase + i * 4;
            String name = String.format("%s_ds%02x_slot%02d", prefix, dsOff, i);

            disassemble(target);
            Function f = getFunctionAt(target);
            if (f == null) {
                f = createFunction(target, name);
                if (f != null) created++;
            } else if (f.getName().startsWith("FUN_")) {
                f.setName(name, SourceType.USER_DEFINED);
            }
        }
        println(String.format("Registered %d exports (%d new functions) for %s", count, created, prog));
    }
}
