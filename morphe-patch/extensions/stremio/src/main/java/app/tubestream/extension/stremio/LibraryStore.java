package app.tubestream.extension.stremio;

import android.content.Context;
import android.content.SharedPreferences;
import com.google.gson.Gson;
import com.google.gson.reflect.TypeToken;

import java.lang.reflect.Type;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

public final class LibraryStore {
    private static final String PREF_NAME = "tubestream_library_v2";
    private static final String KEY_SAVED = "saved_items_json";
    private static final String KEY_WATCHED = "watched_episodes";
    private static final String KEY_PROGRESS = "continue_watching_json";

    public static final class SavedItem {
        public String id;
        public String type;
        public String name;
        public String poster;
        public String year;
        public String rating;
        public long savedAt;
    }

    public static final class ProgressItem {
        public String metaId;
        public String videoId;
        public String type;
        public String name;
        public String poster;
        public String episodeLabel;
        public long positionMs;
        public long durationMs;
        public long updatedAt;
    }

    private final SharedPreferences prefs;
    private final Gson gson = new Gson();
    private final Type savedMapType = new TypeToken<Map<String, SavedItem>>() {}.getType();
    private final Type progressMapType = new TypeToken<Map<String, ProgressItem>>() {}.getType();

    public LibraryStore(Context context) {
        this.prefs = context.getApplicationContext()
            .getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE);
    }

    public synchronized boolean isSaved(String metaId) {
        return getSavedMap().containsKey(metaId);
    }

    public synchronized void toggleSaved(SavedItem item) {
        if (item == null || item.id == null) return;
        Map<String, SavedItem> map = getSavedMap();
        if (map.containsKey(item.id)) {
            map.remove(item.id);
        } else {
            item.savedAt = System.currentTimeMillis();
            map.put(item.id, item);
        }
        prefs.edit().putString(KEY_SAVED, gson.toJson(map)).apply();
    }

    public synchronized List<SavedItem> getSavedItems() {
        List<SavedItem> list = new ArrayList<>(getSavedMap().values());
        list.sort(Comparator.comparingLong((SavedItem s) -> s.savedAt).reversed());
        return list;
    }

    public synchronized boolean isWatched(String videoId) {
        return prefs.getStringSet(KEY_WATCHED, new HashSet<>()).contains(videoId);
    }

    public synchronized int getWatchedCount() {
        return prefs.getStringSet(KEY_WATCHED, new HashSet<>()).size();
    }

    public synchronized void setWatched(String videoId, boolean watched) {
        if (videoId == null) return;
        Set<String> set = new HashSet<>(prefs.getStringSet(KEY_WATCHED, new HashSet<>()));
        if (watched) set.add(videoId);
        else set.remove(videoId);
        prefs.edit().putStringSet(KEY_WATCHED, set).apply();
    }

    public synchronized void saveProgress(ProgressItem item) {
        if (item == null || item.videoId == null) return;
        Map<String, ProgressItem> map = getProgressMap();
        if (item.positionMs <= 3000L) {
            map.remove(item.videoId);
        } else {
            item.updatedAt = System.currentTimeMillis();
            map.put(item.videoId, item);
        }
        prefs.edit().putString(KEY_PROGRESS, gson.toJson(map)).apply();
    }

    public synchronized long getPositionMs(String videoId) {
        ProgressItem item = getProgressMap().get(videoId);
        return item != null ? item.positionMs : 0L;
    }

    public synchronized List<ProgressItem> getContinueWatching() {
        List<ProgressItem> list = new ArrayList<>(getProgressMap().values());
        list.sort(Comparator.comparingLong((ProgressItem p) -> p.updatedAt).reversed());
        return list.size() > 20 ? list.subList(0, 20) : list;
    }

    private Map<String, SavedItem> getSavedMap() {
        try {
            Map<String, SavedItem> map = gson.fromJson(prefs.getString(KEY_SAVED, "{}"), savedMapType);
            return map != null ? new HashMap<>(map) : new HashMap<>();
        } catch (Throwable t) {
            return new HashMap<>();
        }
    }

    private Map<String, ProgressItem> getProgressMap() {
        try {
            Map<String, ProgressItem> map = gson.fromJson(prefs.getString(KEY_PROGRESS, "{}"), progressMapType);
            return map != null ? new HashMap<>(map) : new HashMap<>();
        } catch (Throwable t) {
            return new HashMap<>();
        }
    }
}
