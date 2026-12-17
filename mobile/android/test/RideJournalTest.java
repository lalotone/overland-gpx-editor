package com.wails.app;

import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.List;
import java.util.Locale;

import static org.junit.Assert.*;

public class RideJournalTest {
    @Rule public TemporaryFolder folder = new TemporaryFolder();

    private static List<String> lines(File file) throws Exception { return Files.readAllLines(file.toPath()); }

    @Test public void writesEachFixAtOnceInAnyLocale() throws Exception {
        File file = new File(folder.getRoot(), "ride/active.jsonl");
        Locale before = Locale.getDefault();
        Locale.setDefault(new Locale("es", "ES")); // decimal commas are not JSON
        try (RideJournal journal = new RideJournal(file, 1000)) {
            assertTrue(journal.add(2000, 42.1234567, -0.5, 4.25f, 812.34));
            assertTrue(journal.add(3000, 42.1244567, -0.5, 4f, null));
            // Read before closing: a killed process never closes the file.
            assertEquals(List.of("{\"seg\":1000}",
                "{\"t\":2000,\"lat\":42.1234567,\"lon\":-0.5000000,\"acc\":4.3,\"ele\":812.3}",
                "{\"t\":3000,\"lat\":42.1244567,\"lon\":-0.5000000,\"acc\":4.0}"), lines(file));
        } finally {
            Locale.setDefault(before);
        }
    }

    @Test public void refusesVagueStaleAndParkedFixes() throws Exception {
        File file = folder.newFile();
        try (RideJournal journal = new RideJournal(file, 0)) {
            assertFalse(journal.add(1000, 42, 1, 51f, null));
            assertFalse(journal.add(1000, 42, 1, Float.NaN, null));
            assertFalse(journal.add(1000, Double.NaN, 1, 5f, null));
            assertTrue(journal.add(1000, 42, 1, 5f, null));
            assertFalse("same second", journal.add(1000, 42.01, 1, 5f, null));
            assertFalse("3 m of jitter", journal.add(2000, 42.00003, 1, 5f, null));
            assertTrue("11 m on", journal.add(3000, 42.0001, 1, 5f, null));
        }
        assertEquals(3, lines(file).size());
    }

    @Test public void reopeningContinuesInANewSegmentAfterATornLine() throws Exception {
        File file = folder.newFile();
        try (RideJournal journal = new RideJournal(file, 1)) { journal.add(1000, 42, 1, 5f, null); }
        Files.write(file.toPath(), "{\"t\":20".getBytes(StandardCharsets.UTF_8), java.nio.file.StandardOpenOption.APPEND);
        try (RideJournal journal = new RideJournal(file, 5000)) { assertTrue(journal.add(6000, 42, 1, 5f, null)); }
        List<String> lines = lines(file);
        assertEquals(5, lines.size());
        assertEquals("{\"t\":20", lines.get(2));
        assertEquals("{\"seg\":5000}", lines.get(3));
    }
}
