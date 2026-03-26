# Installation Guide

This guide will help you set up and run the Product Traceability System on your local machine.

## Prerequisites

- Node.js (v14 or higher)
- npm (v6 or higher)
- PostgreSQL (v10 or higher)

## Database Setup

1. Create a new PostgreSQL database for the application:

```sql
CREATE DATABASE traceability;
```

2. Connect to the database and create the required function:

```sql
CREATE OR REPLACE FUNCTION get_full_traceability(jsn_or_gok TEXT) 
RETURNS JSONB AS $$ 
DECLARE 
    jsn_value TEXT; 
    part_row RECORD; 
    result JSONB; 
BEGIN 
    -- 1. Localizar el JSN si se dio un GOK 
    SELECT jsn INTO jsn_value 
    FROM part 
    WHERE jsn = jsn_or_gok OR gok = jsn_or_gok; 

    IF jsn_value IS NULL THEN 
        RAISE EXCEPTION 'No part found with JSN or GOK: %', jsn_or_gok; 
    END IF; 

    -- 2. Obtener datos del part + categoría 
    SELECT p.*, c.* 
    INTO part_row 
    FROM part p 
    LEFT JOIN catid c ON p.jsn_catid = c.jsn_catid 
    WHERE p.jsn = jsn_value; 

    -- 3. Armar el JSON 
    SELECT jsonb_build_object( 
        'station_group', ( 
            SELECT jsonb_build_object( 
                'group_id', sg.group_id, 
                'group_name', sg.group_name 
            ) 
            FROM process pr 
            JOIN station s ON pr.station_id = s.station_id 
            JOIN station_group sg ON s.group_id = sg.group_id 
            WHERE pr.part_id = part_row.id 
            ORDER BY pr.timestamp DESC 
            LIMIT 1 
        ), 
        'station', ( 
            SELECT jsonb_build_object( 
                'station_id', s.station_id, 
                'group_id', s.group_id, 
                'station_name', s.station_name, 
                'prev_stations', s.prev_stations, 
                'expected_marriage_count', s.expected_marriage_count 
            ) 
            FROM process pr 
            JOIN station s ON pr.station_id = s.station_id 
            WHERE pr.part_id = part_row.id 
            ORDER BY pr.timestamp DESC 
            LIMIT 1 
        ), 
        'catid', jsonb_build_object( 
            'jsn_catid', part_row.jsn_catid, 
            'description', part_row.description 
        ), 
        'part', jsonb_build_object( 
            'id', part_row.id, 
            'jsn', part_row.jsn, 
            'jsn_catid', part_row.jsn_catid, 
            'gok', part_row.gok, 
            'zpl', part_row.zpl, 
            'timestamp', part_row.timestamp 
        ), 
        'process', ( 
            SELECT jsonb_agg( 
                jsonb_build_object( 
                    'id', pr.id, 
                    'part_id', pr.part_id, 
                    'station_id', pr.station_id, 
                    'result_data', pr.result_data, 
                    'result_status', pr.result_status, 
                    'container_serial', pr.container_serial, 
                    'execute_function', pr.execute_function, 
                    'image_path', pr.image_path, 
                    'bypass_enable', pr.bypass_enable, 
                    'timestamp', pr.timestamp 
                ) 
            ) 
            FROM process pr 
            WHERE pr.part_id = part_row.id 
        ), 
        'marriage', ( 
            SELECT jsonb_agg( 
                jsonb_build_object( 
                    'lead_jsn', m.lead_jsn, 
                    'jsn', m.jsn, 
                    'timestamp', m.timestamp 
                ) 
            ) 
            FROM marriage m 
            WHERE m.lead_jsn = part_row.jsn OR m.jsn = part_row.jsn 
        ), 
        'lead_jsn_list', ( 
            SELECT jsonb_build_object( 
                'lead_jsn', lj.lead_jsn, 
                'timestamp', lj.timestamp 
            ) 
            FROM lead_jsn_list lj 
            WHERE lj.lead_jsn = part_row.jsn 
            ORDER BY lj.timestamp DESC 
            LIMIT 1 
        ) 
    ) INTO result; 

    RETURN result; 
END; 
$$ LANGUAGE plpgsql;
```

3. Create the necessary tables and populate them with sample data (if needed):

```sql
-- Create tables
CREATE TABLE catid (
    jsn_catid TEXT PRIMARY KEY,
    description TEXT
);

CREATE TABLE part (
    id SERIAL PRIMARY KEY,
    jsn TEXT UNIQUE,
    jsn_catid TEXT REFERENCES catid(jsn_catid),
    gok TEXT UNIQUE,
    zpl TEXT,
    timestamp TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE station_group (
    group_id SERIAL PRIMARY KEY,
    group_name TEXT
);

CREATE TABLE station (
    station_id SERIAL PRIMARY KEY,
    group_id INTEGER REFERENCES station_group(group_id),
    station_name TEXT,
    prev_stations INTEGER[],
    expected_marriage_count INTEGER DEFAULT 0
);

CREATE TABLE process (
    id SERIAL PRIMARY KEY,
    part_id INTEGER REFERENCES part(id),
    station_id INTEGER REFERENCES station(station_id),
    result_data TEXT,
    result_status INTEGER,
    container_serial TEXT,
    execute_function INTEGER,
    image_path TEXT,
    bypass_enable INTEGER DEFAULT 0,
    timestamp TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE marriage (
    lead_jsn TEXT REFERENCES part(jsn),
    jsn TEXT REFERENCES part(jsn),
    timestamp TIMESTAMPTZ DEFAULT NOW(),
    PRIMARY KEY (lead_jsn, jsn)
);

CREATE TABLE lead_jsn_list (
    lead_jsn TEXT REFERENCES part(jsn),
    timestamp TIMESTAMPTZ DEFAULT NOW(),
    PRIMARY KEY (lead_jsn)
);

-- Insert sample data
INSERT INTO catid (jsn_catid, description) VALUES ('CAT001', 'Model A');

INSERT INTO part (jsn, jsn_catid, gok, zpl) 
VALUES ('JSN123456', 'CAT001', 'GOK9876', 'ZPL5432');

INSERT INTO station_group (group_id, group_name) 
VALUES (1, 'System 4');

INSERT INTO station (station_id, group_id, station_name, prev_stations, expected_marriage_count) 
VALUES 
(99, 1, 'Initial Process', ARRAY[]::INTEGER[], 0),
(100, 1, 'Middle Process', ARRAY[99]::INTEGER[], 0),
(101, 1, 'Endform Inspection', ARRAY[99, 100]::INTEGER[], 2);

INSERT INTO process (part_id, station_id, result_data, result_status, container_serial, execute_function, image_path) 
VALUES 
(1, 99, 'pressure=45.2;flow=12.3', 2, 'C001238', 37, NULL),
(1, 100, 'angle=90.2;tolerance=0.5', 1, 'C001238', 42, NULL),
(1, 101, 'diameter=12.04;depth=5.43', 1, 'C001238', 55, '/images/endform/JSN123456_20250802.png');

INSERT INTO part (jsn, jsn_catid, gok, zpl) 
VALUES 
('JSN987654', 'CAT001', 'GOK1234', 'ZPL1111'),
('JSN654321', 'CAT001', 'GOK5678', 'ZPL2222');

INSERT INTO marriage (lead_jsn, jsn) 
VALUES 
('JSN123456', 'JSN987654'),
('JSN123456', 'JSN654321');

INSERT INTO lead_jsn_list (lead_jsn) 
VALUES ('JSN123456');
```

## Application Setup

1. Clone or download this repository to your local machine.

2. Navigate to the project directory:

```bash
cd WebTraceability
```

3. Install the required dependencies:

```bash
npm install
```

4. Create a `.env` file based on the provided `.env.example`:

```bash
cp .env.example .env
```

5. Edit the `.env` file with your PostgreSQL database credentials:

```
DB_USER=your_postgres_username
DB_HOST=localhost
DB_NAME=traceability
DB_PASSWORD=your_postgres_password
DB_PORT=5432

PORT=3000
NODE_ENV=development
```

## Running the Application

1. Start the server:

```bash
npm start
```

For development with auto-restart on file changes:

```bash
npm run dev
```

2. Open your web browser and navigate to:

```
http://localhost:3000
```

3. You should now see the Product Traceability System interface. Enter a JSN or GOK code (e.g., "JSN123456" or "GOK9876") to search for product information.

## Troubleshooting

- If you encounter database connection issues, verify your PostgreSQL credentials in the `.env` file.
- Make sure PostgreSQL is running and accessible.
- Check the server logs for any error messages.
- Verify that all required tables and the function have been created in the database.

## Demo Mode

If you want to test the UI without connecting to a database, you can modify the `script.js` file:

1. Open `script.js`
2. Find the line `const useSampleData = false;` and change it to `const useSampleData = true;`
3. Refresh the page in your browser

This will use sample data instead of making actual API calls to the server.