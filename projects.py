"""Seudónimos de proyecto: nombres ficticios estables para los repositorios (atributos vcs.*).

La correspondencia clave real → nombre ficticio se guarda en data/projects.json (ignorado
por git). La comparten el servidor y el exportador, que son procesos distintos.
"""
import fcntl
import json
import os
import re
import tempfile

# El orden importa: se asignan por orden de primera aparición de cada proyecto.
NAMES = (
    "GestionClinica ControlAlmacen ReservasHotel FlotaLogistica RecursosHumanos ComercioOnline "
    "ExpedientesLegales MantenimientoIndustrial SegurosCartera ObrasConstruccion AtencionCiudadana "
    "LaboratorioCalidad FacturacionElectronica ContabilidadGeneral TesoreriaCorporativa NominasPersonal "
    "ComprasProveedores VentasMayoristas CampusFormacion MatriculaUniversitaria BibliotecaMunicipal "
    "HistorialPacientes CitasMedicas FarmaciaHospitalaria RehabilitacionDeportiva VeterinariaCentral "
    "ResidenciaMayores ProduccionAgricola GestionGanadera RiegoInteligente BodegaVinicola "
    "LonjaPesquera ExplotacionForestal TransporteEscolar RutasReparto PuertoMercancias "
    "OperacionesAeroportuarias BilleteriaFerroviaria AlquilerVehiculos TallerMecanico "
    "AparcamientoUrbano RecogidaResiduos SuministroAgua RedElectrica ParqueSolar "
    "EficienciaEnergetica AlumbradoPublico PadronMunicipal RecaudacionTributaria LicenciasUrbanisticas "
    "RegistroCivil ContratacionPublica SubvencionesAyudas ParticipacionVecinal EmergenciasProvinciales "
    "ProteccionAmbiental CatastroTerritorial AdministracionFincas CarteraInmobiliaria HipotecasPrestamos "
    "BancaDigital InversionPatrimonial SiniestrosPolizas AuditoriaInterna CumplimientoNormativo "
    "PropiedadIntelectual NotariaDigital SeleccionTalento EvaluacionDesempeno PrevencionRiesgos "
    "RestauranteCadena CateringEventos AgenciaViajes OficinaTurismo MuseoColecciones "
    "TeatroTaquilla FestivalCultural ClubDeportivo GimnasioSocios EditorialPublicaciones "
    "EmisoraContenidos ImprentaPedidos FabricaTextil PlantaEnvasado AceriaProcesos "
    "CanteraExtraccion AstilleroNaval EnsamblajeElectronico DistribucionFarmaceutica "
    "SupermercadoRegional FranquiciaModa FidelizacionClientes SoporteTecnico CentroLlamadas "
    "MensajeriaUrgente DonacionesSolidarias CooperativaSocios CongresosFerias ObservatorioMeteorologico HuertosUrbanos"
).split()

FILE_NAME = "projects.json"
PSEUDO_RE = re.compile(r"^(?:%s)(?:-v(?:[2-9]|[1-9]\d+))?$" % "|".join(NAMES))


def is_pseudonym(value):
    return isinstance(value, str) and bool(PSEUDO_RE.match(value))


def normalize(name):
    """Forma comparable de un nombre: sin mayúsculas ni separadores."""
    return re.sub(r"[\s._\-]", "", str(name)).lower()


def repo_key(attrs):
    """Clave interna del repositorio (propietario/nombre) o None. Nunca sale del equipo."""
    name = str(attrs.get("vcs.repository.name") or "").strip()
    if not name:
        return None
    owner = str(attrs.get("vcs.owner.name") or "").strip()
    return f"{owner}/{name}".lower()


def _sequence():
    """GestionClinica … y, agotada la lista, GestionClinica-v2 …, -v3 …"""
    cycle = 1
    while True:
        for n in NAMES:
            yield n if cycle == 1 else f"{n}-v{cycle}"
        cycle += 1


def _read(path):
    """Correspondencia guardada. Si está dañada se falla: reasignar cambiaría los nombres."""
    try:
        with open(path, "r", encoding="utf-8") as fh:
            doc = json.load(fh)
    except FileNotFoundError:
        return {}
    mapping = doc.get("projects") if isinstance(doc, dict) else None
    if not isinstance(mapping, dict) or not all(is_pseudonym(v) for v in mapping.values()):
        raise ValueError(f"{path}: correspondencia de proyectos no válida")
    return mapping


def _write(path, mapping):
    """Escritura atómica: quien lea ve el fichero anterior o el nuevo, nunca a medias."""
    fd, tmp = tempfile.mkstemp(dir=os.path.dirname(path), prefix=FILE_NAME + ".", suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            json.dump({"version": 1, "projects": mapping}, fh, ensure_ascii=False, indent=2)
            fh.write("\n")
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)


def assign(data_dir, first_seen):
    """first_seen: clave de repositorio → primer ts visto. Devuelve clave → seudónimo."""
    if not first_seen:
        return {}
    path = os.path.join(str(data_dir), FILE_NAME)
    mapping = _read(path)
    if any(k not in mapping for k in first_seen):
        # Cerrojo sobre el propio directorio: no deja ficheros nuevos en data/.
        lock = os.open(str(data_dir), os.O_RDONLY)
        try:
            fcntl.flock(lock, fcntl.LOCK_EX)
            mapping = _read(path)  # otro proceso puede haber asignado mientras tanto
            used = set(mapping.values())
            # Un nombre ficticio nunca coincide con un repositorio o propietario real conocido.
            real = {normalize(part) for key in (*mapping, *first_seen) for part in key.split("/") if part}
            free = (p for p in _sequence() if p not in used and normalize(p) not in real)
            for key in sorted((k for k in first_seen if k not in mapping), key=lambda k: (first_seen[k], k)):
                mapping[key] = next(free)
            _write(path, mapping)
        finally:
            os.close(lock)
    return {k: mapping[k] for k in first_seen}
