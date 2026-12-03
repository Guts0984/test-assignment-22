# WorkManager creates its Room database by reflection; R8 must keep the constructor.
-keep class * extends androidx.room.RoomDatabase { <init>(); }
