package com.minhabalanca.app

import android.content.Intent
import android.net.Uri
import androidx.activity.result.ActivityResultLauncher
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.HealthConnectFeatures
import androidx.health.connect.client.PermissionController
import androidx.health.connect.client.aggregate.AggregateMetric
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.ActiveCaloriesBurnedRecord
import androidx.health.connect.client.records.DistanceRecord
import androidx.health.connect.client.records.ExerciseSessionRecord
import androidx.health.connect.client.records.FloorsClimbedRecord
import androidx.health.connect.client.records.HeartRateRecord
import androidx.health.connect.client.records.HeartRateVariabilityRmssdRecord
import androidx.health.connect.client.records.OxygenSaturationRecord
import androidx.health.connect.client.records.Record
import androidx.health.connect.client.records.RespiratoryRateRecord
import androidx.health.connect.client.records.RestingHeartRateRecord
import androidx.health.connect.client.records.SleepSessionRecord
import androidx.health.connect.client.records.StepsRecord
import androidx.health.connect.client.records.TotalCaloriesBurnedRecord
import androidx.health.connect.client.records.Vo2MaxRecord
import androidx.health.connect.client.request.AggregateGroupByPeriodRequest
import androidx.health.connect.client.request.AggregateRequest
import androidx.health.connect.client.request.ReadRecordsRequest
import androidx.health.connect.client.time.TimeRangeFilter
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.Period
import java.time.ZoneId
import kotlin.reflect.KClass

/**
 * Lê do Health Connect os dados que o Garmin Connect (ou outro app) grava lá:
 * passos, distância, calorias, andares, frequência cardíaca, FC de repouso,
 * sono com fases, treinos, SpO2, respiração, VFC e VO2 máx.
 *
 * Só leitura. Os dados vão para o JavaScript do app, que guarda tudo no
 * próprio celular, junto com as pesagens.
 */
@CapacitorPlugin(name = "HealthConnect")
class HealthConnectPlugin : Plugin() {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private var permissionLauncher: ActivityResultLauncher<Set<String>>? = null
    private var pendingCall: PluginCall? = null

    private val readTypes: Map<String, KClass<out Record>> = linkedMapOf(
        "steps" to StepsRecord::class,
        "distance" to DistanceRecord::class,
        "totalCalories" to TotalCaloriesBurnedRecord::class,
        "activeCalories" to ActiveCaloriesBurnedRecord::class,
        "floors" to FloorsClimbedRecord::class,
        "heartRate" to HeartRateRecord::class,
        "restingHeartRate" to RestingHeartRateRecord::class,
        "sleep" to SleepSessionRecord::class,
        "exercise" to ExerciseSessionRecord::class,
        "oxygenSaturation" to OxygenSaturationRecord::class,
        "respiratoryRate" to RespiratoryRateRecord::class,
        "hrv" to HeartRateVariabilityRmssdRecord::class,
        "vo2max" to Vo2MaxRecord::class,
    )

    private fun readPermission(type: KClass<out Record>) = HealthPermission.getReadPermission(type)

    override fun load() {
        permissionLauncher = activity.registerForActivityResult(
            PermissionController.createRequestPermissionResultContract()
        ) { granted ->
            val call = pendingCall ?: return@registerForActivityResult
            pendingCall = null
            call.resolve(grantedResult(granted))
        }
    }

    private fun client() = HealthConnectClient.getOrCreate(context)

    private fun historyAvailable(c: HealthConnectClient): Boolean = try {
        c.features.getFeatureStatus(HealthConnectFeatures.FEATURE_READ_HEALTH_DATA_HISTORY) ==
            HealthConnectFeatures.FEATURE_STATUS_AVAILABLE
    } catch (e: Exception) {
        false
    }

    private fun wantedPermissions(c: HealthConnectClient): Set<String> {
        val set = readTypes.values.map { readPermission(it) }.toMutableSet()
        if (historyAvailable(c)) set += HealthPermission.PERMISSION_READ_HEALTH_DATA_HISTORY
        return set
    }

    private fun grantedResult(granted: Set<String>): JSObject {
        val names = JSArray()
        readTypes.forEach { (name, type) -> if (readPermission(type) in granted) names.put(name) }
        return JSObject()
            .put("granted", names)
            .put("count", names.length())
            .put("total", readTypes.size)
            .put("history", HealthPermission.PERMISSION_READ_HEALTH_DATA_HISTORY in granted)
    }

    @PluginMethod
    fun availability(call: PluginCall) {
        val status = when (HealthConnectClient.getSdkStatus(context)) {
            HealthConnectClient.SDK_AVAILABLE -> "available"
            HealthConnectClient.SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED -> "update_required"
            else -> "unavailable"
        }
        call.resolve(JSObject().put("status", status))
    }

    @PluginMethod
    fun getGranted(call: PluginCall) {
        scope.launch {
            try {
                call.resolve(grantedResult(client().permissionController.getGrantedPermissions()))
            } catch (e: Exception) {
                call.reject(e.message ?: e.toString())
            }
        }
    }

    @PluginMethod
    fun authorize(call: PluginCall) {
        scope.launch {
            try {
                val c = client()
                val wanted = wantedPermissions(c)
                val granted = c.permissionController.getGrantedPermissions()
                if (granted.containsAll(wanted)) {
                    call.resolve(grantedResult(granted))
                    return@launch
                }
                val launcher = permissionLauncher
                if (launcher == null) {
                    call.reject("Permissões indisponíveis")
                    return@launch
                }
                pendingCall = call
                launcher.launch(wanted)
            } catch (e: Exception) {
                call.reject(e.message ?: e.toString())
            }
        }
    }

    /** Abre as configurações do Health Connect (ou a Play Store, se precisar instalar/atualizar). */
    @PluginMethod
    fun openSettings(call: PluginCall) {
        try {
            val status = HealthConnectClient.getSdkStatus(context)
            val intent = if (status == HealthConnectClient.SDK_AVAILABLE) {
                Intent(HealthConnectClient.ACTION_HEALTH_CONNECT_SETTINGS)
            } else {
                Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=com.google.android.apps.healthdata"))
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            context.startActivity(intent)
            call.resolve()
        } catch (e: Exception) {
            call.reject(e.message ?: e.toString())
        }
    }

    /** Lê os dias entre start e end (AAAA-MM-DD, inclusive). */
    @PluginMethod
    fun readDays(call: PluginCall) {
        val start = call.getString("start")?.let { LocalDate.parse(it) }
        val end = call.getString("end")?.let { LocalDate.parse(it) }
        if (start == null || end == null || end < start) {
            call.reject("Informe start e end no formato AAAA-MM-DD")
            return
        }
        scope.launch {
            try {
                val result = withContext(Dispatchers.IO) { read(start, end) }
                call.resolve(result)
            } catch (e: Exception) {
                call.reject(e.message ?: e.toString())
            }
        }
    }

    private suspend fun <T : Record> readAll(c: HealthConnectClient, type: KClass<T>, filter: TimeRangeFilter): List<T> {
        val out = mutableListOf<T>()
        var token: String? = null
        do {
            val resp = c.readRecords(ReadRecordsRequest(type, filter, pageSize = 1000, pageToken = token))
            out += resp.records
            token = resp.pageToken
        } while (token != null)
        return out
    }

    private suspend fun read(start: LocalDate, end: LocalDate): JSObject {
        val c = client()
        val granted = c.permissionController.getGrantedPermissions()
        fun has(type: KClass<out Record>) = readPermission(type) in granted

        val zone = ZoneId.systemDefault()
        val days = sortedMapOf<LocalDate, JSObject>()
        fun day(d: LocalDate): JSObject = days.getOrPut(d) { JSObject().put("date", d.toString()) }
        fun dateOf(i: Instant): LocalDate = i.atZone(zone).toLocalDate()
        val t0 = start.atStartOfDay()
        val t1 = end.plusDays(1).atStartOfDay()
        val origins = mutableSetOf<String>()
        val errors = JSArray()

        // ---- Totais por dia (o Health Connect já remove duplicatas entre apps) ----
        val metrics = mutableSetOf<AggregateMetric<*>>()
        if (has(StepsRecord::class)) metrics += StepsRecord.COUNT_TOTAL
        if (has(DistanceRecord::class)) metrics += DistanceRecord.DISTANCE_TOTAL
        if (has(TotalCaloriesBurnedRecord::class)) metrics += TotalCaloriesBurnedRecord.ENERGY_TOTAL
        if (has(ActiveCaloriesBurnedRecord::class)) metrics += ActiveCaloriesBurnedRecord.ACTIVE_CALORIES_TOTAL
        if (has(FloorsClimbedRecord::class)) metrics += FloorsClimbedRecord.FLOORS_CLIMBED_TOTAL
        if (has(HeartRateRecord::class)) {
            metrics += HeartRateRecord.BPM_MIN
            metrics += HeartRateRecord.BPM_MAX
        }
        if (has(RestingHeartRateRecord::class)) metrics += RestingHeartRateRecord.BPM_AVG
        if (metrics.isNotEmpty()) {
            try {
                var cs = t0
                while (cs < t1) {
                    val ce = minOf(cs.plusDays(60), t1)
                    val buckets = c.aggregateGroupByPeriod(
                        AggregateGroupByPeriodRequest(metrics, TimeRangeFilter.between(cs, ce), Period.ofDays(1))
                    )
                    for (b in buckets) {
                        val r = b.result
                        val o = day(b.startTime.toLocalDate())
                        r[StepsRecord.COUNT_TOTAL]?.let { o.put("steps", it) }
                        r[DistanceRecord.DISTANCE_TOTAL]?.let { o.put("distance", Math.round(it.inMeters)) }
                        r[TotalCaloriesBurnedRecord.ENERGY_TOTAL]?.let { o.put("kcalTotal", Math.round(it.inKilocalories)) }
                        r[ActiveCaloriesBurnedRecord.ACTIVE_CALORIES_TOTAL]?.let { o.put("kcalActive", Math.round(it.inKilocalories)) }
                        r[FloorsClimbedRecord.FLOORS_CLIMBED_TOTAL]?.let { o.put("floors", Math.round(it)) }
                        r[HeartRateRecord.BPM_MIN]?.let { o.put("minHr", it) }
                        r[HeartRateRecord.BPM_MAX]?.let { o.put("maxHr", it) }
                        r[RestingHeartRateRecord.BPM_AVG]?.let { o.put("restingHr", it) }
                    }
                    cs = ce
                }
            } catch (e: Exception) {
                errors.put("totais: ${e.message}")
            }
        }

        // ---- Sono: a noite pertence ao dia em que você acorda ----
        if (has(SleepSessionRecord::class)) {
            try {
                for (s in readAll(c, SleepSessionRecord::class, TimeRangeFilter.between(t0.minusHours(14), t1))) {
                    val d = dateOf(s.endTime)
                    if (d < start || d > end) continue
                    var deep = 0L; var light = 0L; var rem = 0L; var awake = 0L
                    for (st in s.stages) {
                        val sec = Duration.between(st.startTime, st.endTime).seconds
                        when (st.stage) {
                            SleepSessionRecord.STAGE_TYPE_DEEP -> deep += sec
                            SleepSessionRecord.STAGE_TYPE_REM -> rem += sec
                            SleepSessionRecord.STAGE_TYPE_AWAKE,
                            SleepSessionRecord.STAGE_TYPE_AWAKE_IN_BED,
                            SleepSessionRecord.STAGE_TYPE_OUT_OF_BED -> awake += sec
                            else -> light += sec // leve, "dormindo" sem fase, desconhecido
                        }
                    }
                    var total = deep + light + rem
                    if (s.stages.isEmpty()) total = Duration.between(s.startTime, s.endTime).seconds
                    if (total < 1800) continue // cochilo curto ou registro incompleto
                    origins += s.metadata.dataOrigin.packageName
                    val o = day(d)
                    val prev = o.optJSONObject("sleep")
                    val sleep = JSObject()
                    fun sum(k: String, v: Long) = sleep.put(k, v + (prev?.optLong(k) ?: 0L))
                    sum("total", total); sum("deep", deep); sum("light", light); sum("rem", rem); sum("awake", awake)
                    val st = s.startTime.toEpochMilli(); val en = s.endTime.toEpochMilli()
                    sleep.put("start", if (prev != null) minOf(prev.optLong("start", st), st) else st)
                    sleep.put("end", if (prev != null) maxOf(prev.optLong("end", en), en) else en)
                    o.put("sleep", sleep)
                }
            } catch (e: Exception) {
                errors.put("sono: ${e.message}")
            }
        }

        // ---- Médias diárias de leituras pontuais ----
        suspend fun <T : Record> dailyAvg(type: KClass<T>, key: String, decimals: Int, time: (T) -> Instant, value: (T) -> Double) {
            if (!has(type)) return
            try {
                val acc = mutableMapOf<LocalDate, MutableList<Double>>()
                for (r in readAll(c, type, TimeRangeFilter.between(t0, t1))) {
                    acc.getOrPut(dateOf(time(r))) { mutableListOf() } += value(r)
                    origins += r.metadata.dataOrigin.packageName
                }
                val f = Math.pow(10.0, decimals.toDouble())
                acc.forEach { (d, v) -> day(d).put(key, Math.round(v.average() * f) / f) }
            } catch (e: Exception) {
                errors.put("$key: ${e.message}")
            }
        }
        dailyAvg(OxygenSaturationRecord::class, "spo2", 0, { it.time }, { it.percentage.value })
        dailyAvg(RespiratoryRateRecord::class, "respiration", 1, { it.time }, { it.rate })
        dailyAvg(HeartRateVariabilityRmssdRecord::class, "hrv", 0, { it.time }, { it.heartRateVariabilityMillis })
        dailyAvg(Vo2MaxRecord::class, "vo2max", 1, { it.time }, { it.vo2MillilitersPerMinuteKilogram })

        // ---- Treinos ----
        val activities = JSArray()
        if (has(ExerciseSessionRecord::class)) {
            try {
                for (e in readAll(c, ExerciseSessionRecord::class, TimeRangeFilter.between(t0, t1))) {
                    origins += e.metadata.dataOrigin.packageName
                    val a = JSObject()
                        .put("id", "hc:" + e.metadata.id)
                        .put("ts", e.startTime.toEpochMilli())
                        .put("type", exerciseKey(e.exerciseType))
                        .put("dur", Duration.between(e.startTime, e.endTime).seconds)
                    e.title?.takeIf { it.isNotBlank() }?.let { a.put("name", it) }
                    val am = mutableSetOf<AggregateMetric<*>>()
                    if (has(DistanceRecord::class)) am += DistanceRecord.DISTANCE_TOTAL
                    if (has(TotalCaloriesBurnedRecord::class)) am += TotalCaloriesBurnedRecord.ENERGY_TOTAL
                    if (has(ActiveCaloriesBurnedRecord::class)) am += ActiveCaloriesBurnedRecord.ACTIVE_CALORIES_TOTAL
                    if (has(HeartRateRecord::class)) { am += HeartRateRecord.BPM_AVG; am += HeartRateRecord.BPM_MAX }
                    if (am.isNotEmpty()) {
                        try {
                            val r = c.aggregate(AggregateRequest(am, TimeRangeFilter.between(e.startTime, e.endTime)))
                            r[DistanceRecord.DISTANCE_TOTAL]?.let { if (it.inMeters > 0) a.put("dist", Math.round(it.inMeters)) }
                            val kcal = r[ActiveCaloriesBurnedRecord.ACTIVE_CALORIES_TOTAL]?.inKilocalories
                                ?: r[TotalCaloriesBurnedRecord.ENERGY_TOTAL]?.inKilocalories
                            kcal?.let { if (it > 0) a.put("kcal", Math.round(it)) }
                            r[HeartRateRecord.BPM_AVG]?.let { a.put("avgHr", it) }
                            r[HeartRateRecord.BPM_MAX]?.let { a.put("maxHr", it) }
                        } catch (_: Exception) { /* sem detalhes deste treino */ }
                    }
                    activities.put(a)
                }
            } catch (e: Exception) {
                errors.put("treinos: ${e.message}")
            }
        }

        val dayArr = JSArray()
        days.values.forEach { dayArr.put(it) }
        val originArr = JSArray()
        origins.forEach { originArr.put(it) }
        return JSObject()
            .put("days", dayArr)
            .put("activities", activities)
            .put("origins", originArr)
            .put("errors", errors)
            .put("granted", grantedResult(granted))
    }

    private fun exerciseKey(t: Int): String = when (t) {
        ExerciseSessionRecord.EXERCISE_TYPE_RUNNING -> "running"
        ExerciseSessionRecord.EXERCISE_TYPE_RUNNING_TREADMILL -> "treadmill_running"
        ExerciseSessionRecord.EXERCISE_TYPE_WALKING -> "walking"
        ExerciseSessionRecord.EXERCISE_TYPE_HIKING -> "hiking"
        ExerciseSessionRecord.EXERCISE_TYPE_BIKING -> "cycling"
        ExerciseSessionRecord.EXERCISE_TYPE_BIKING_STATIONARY -> "indoor_cycling"
        ExerciseSessionRecord.EXERCISE_TYPE_SWIMMING_POOL -> "lap_swimming"
        ExerciseSessionRecord.EXERCISE_TYPE_SWIMMING_OPEN_WATER -> "open_water_swimming"
        ExerciseSessionRecord.EXERCISE_TYPE_STRENGTH_TRAINING,
        ExerciseSessionRecord.EXERCISE_TYPE_WEIGHTLIFTING -> "strength_training"
        ExerciseSessionRecord.EXERCISE_TYPE_HIGH_INTENSITY_INTERVAL_TRAINING -> "hiit"
        ExerciseSessionRecord.EXERCISE_TYPE_ELLIPTICAL -> "elliptical"
        ExerciseSessionRecord.EXERCISE_TYPE_STAIR_CLIMBING -> "stair_climbing"
        ExerciseSessionRecord.EXERCISE_TYPE_ROWING_MACHINE -> "indoor_rowing"
        ExerciseSessionRecord.EXERCISE_TYPE_ROWING -> "rowing"
        ExerciseSessionRecord.EXERCISE_TYPE_YOGA -> "yoga"
        ExerciseSessionRecord.EXERCISE_TYPE_PILATES -> "pilates"
        ExerciseSessionRecord.EXERCISE_TYPE_TENNIS -> "tennis"
        ExerciseSessionRecord.EXERCISE_TYPE_SOCCER -> "soccer"
        ExerciseSessionRecord.EXERCISE_TYPE_BASKETBALL -> "basketball"
        ExerciseSessionRecord.EXERCISE_TYPE_VOLLEYBALL -> "volleyball"
        ExerciseSessionRecord.EXERCISE_TYPE_SURFING -> "surfing"
        ExerciseSessionRecord.EXERCISE_TYPE_PADDLING -> "stand_up_paddleboarding"
        else -> "other"
    }
}
