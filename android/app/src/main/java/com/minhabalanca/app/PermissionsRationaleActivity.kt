package com.minhabalanca.app

import android.os.Bundle
import android.widget.ScrollView
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity

/**
 * Tela de privacidade exigida pelo Health Connect: aparece quando você toca em
 * "Política de privacidade" na tela de permissões.
 */
class PermissionsRationaleActivity : AppCompatActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val pad = (24 * resources.displayMetrics.density).toInt()
        val text = TextView(this).apply {
            setPadding(pad, pad * 2, pad, pad)
            textSize = 16f
            text = """
                Minha Balança — como seus dados de saúde são usados

                O app lê do Health Connect os dados que o seu relógio (por exemplo, o Garmin Connect) grava lá: passos, distância, calorias, andares, frequência cardíaca, sono, treinos, oxigenação, respiração, VFC e VO₂ máx.

                Esses dados são usados só para mostrar seus números, gráficos e a análise da aba Saúde, e para cruzá-los com as pesagens da balança.

                Tudo fica guardado apenas neste celular. Nada é enviado para servidores, vendido ou compartilhado. O app não grava nada no Health Connect.

                Você pode revogar o acesso quando quiser em Configurações → Health Connect → Permissões de apps → Minha Balança.
            """.trimIndent()
        }
        setContentView(ScrollView(this).apply {
            fitsSystemWindows = true
            addView(text)
        })
    }
}
